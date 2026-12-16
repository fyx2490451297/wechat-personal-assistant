"""Atomic, idempotent import. No credentials or user payloads in diagnostics."""
import datetime as dt
from decimal import Decimal
import hashlib
import json
import os
import re
import sys
import uuid
import psycopg
from psycopg.types.json import Jsonb

UNITS={'克':'g','毫升':'ml','枚':'egg','个':'piece'}


def check(ok):
    if not ok:
        raise ValueError('source/target mismatch')


def digest(data):
    return hashlib.sha256(json.dumps(data,sort_keys=True,ensure_ascii=False,
                          allow_nan=False,separators=(',',':')).encode()).hexdigest()


def meals(week):
    start=dt.date.fromisoformat(week['start'])
    dinners={}
    for i,recipes in week['recipes'].items():
        dinners[int(i)]=[i+'/'+str(j) for j in range(len(recipes))]
    rows={r[0]:r[1:] for r in week['grid'][1:]}
    packed=any('周二到周五午餐带前晚便当' in s for s in week['notes'])
    for slot in ('早餐','午餐','晚餐','外购拿铁'):
        if slot not in rows:
            continue
        check(len(rows[slot])==7)
        for i,title in enumerate(rows[slot]):
            date=str(start+dt.timedelta(days=i))
            links=[]
            if slot=='晚餐':
                links=dinners.get(i,[])
            elif slot=='午餐' and packed and 1<=i<=4 and title==rows['晚餐'][i-1]:
                links=dinners.get(i-1,[])
            yield date+'/'+slot,dict(date=date,slot=slot,title=title or '待定',links=links)


class Sync:
    def __init__(self,c):
        self.c=c
        self.stats=dict(changed=0,unchanged=0,removed=0,stock=0,unknown=0,zero=0,
                        recipes=0,menus=0,links=0)

    def begin(self,source):
        self.source=source
        self.previous={(k,t):(i,h,d,v) for k,t,i,h,d,v in self.c.execute(
            """SELECT external_id,entity,local_id,content_hash,deleted_at,source_edited_at
               FROM hub.sync_map WHERE source=%s FOR UPDATE""",(source,))}

    def bind(self,key,entity,edited,data):
        stamp=dt.datetime.fromisoformat(edited)
        check(stamp.tzinfo)
        rec=self.previous.pop((key,entity),None)
        h=digest(data)
        if rec:
            i,old,deleted,version=rec
            check(stamp>=version)
            if not deleted and h==old and stamp==version:
                self.stats['unchanged']+=1
                return i,False
        else:
            i=uuid.uuid4()
        self.c.execute("""INSERT INTO hub.sync_map
            (source,external_id,entity,local_id,source_edited_at,content_hash,evidence)
            VALUES (%s,%s,%s,%s,%s,%s,%s)
            ON CONFLICT(source,external_id,entity) DO UPDATE SET
            source_edited_at=excluded.source_edited_at,content_hash=excluded.content_hash,
            evidence=excluded.evidence,deleted_at=NULL""",
            (self.source,key,entity,i,stamp,h,Jsonb(data)))
        self.stats['changed']+=1
        return i,not rec or deleted is not None or h!=old

    def finish(self,version):
        for (key,kind),(_,_,deleted,_) in self.previous.items():
            if deleted:
                continue
            self.c.execute("""UPDATE hub.sync_map SET deleted_at=now()
                WHERE source=%s AND external_id=%s AND entity=%s""",(self.source,key,kind))
            self.stats['removed']+=1
        self.c.execute("""INSERT INTO hub.sync_checkpoint(source,watermark) VALUES(%s,%s)
           ON CONFLICT(source) DO UPDATE SET watermark=excluded.watermark
           WHERE hub.sync_checkpoint.watermark IS DISTINCT FROM excluded.watermark""",(self.source,version))

    def stock(self,data):
        items=data['items']
        check(items and len({r['id'] for r in items})==len(items))
        self.begin('stock:'+data['source'])
        for r in items:
            key,stamp=r['id'],r['edited']
            unit=UNITS[r['unit']]
            i,write=self.bind(key,'ingredient',stamp,{k:r[k] for k in ('name','unit','floor','staple','note')})
            if write:
                self.c.execute("""INSERT INTO hub.ingredient(id,name,unit,reorder_level,staple,source_note)
                  VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT(id) DO UPDATE SET name=excluded.name,
                  unit=excluded.unit,reorder_level=excluded.reorder_level,staple=excluded.staple,
                  source_note=excluded.source_note""",(i,r['name'],unit,r['floor'],r['staple'],r['note']))
            lot,write=self.bind(key,'stock_lot',stamp,r)
            date=dt.date.fromisoformat(r['counted'][:10]) if r['counted'] else None
            if write:
                self.c.execute("""INSERT INTO hub.stock_lot(id,ingredient_id,lot_key,quantity,counted_on)
                    VALUES(%s,%s,'notion-total',%s,%s) ON CONFLICT(id) DO UPDATE SET
                    quantity=excluded.quantity,counted_on=excluded.counted_on,revision=hub.stock_lot.revision+1""",
                    (lot,i,r['qty'],date))
            def number(v):
                return None if v is None else Decimal(str(v))
            actual=self.c.execute("""SELECT name,unit,reorder_level,staple,source_note,quantity,counted_on
                FROM hub.ingredient i JOIN hub.stock_lot l ON l.ingredient_id=i.id
                WHERE i.id=%s AND l.id=%s""",(i,lot)).fetchone()
            check(actual==(r['name'],unit,number(r['floor']),r['staple'],r['note'],number(r['qty']),date))
            self.stats['stock']+=1
            self.stats['unknown']+=int(r['qty'] is None)
            self.stats['zero']+=int(r['qty']==0)
        self.finish(max(r['edited'] for r in items))

    def week(self,w):
        self.begin('week:'+w['id'])
        stamp=w['edited']
        self.bind(w['id'],'week',stamp,w)
        versions={}
        for idx,pair in w['recipes'].items():
            for pos,d in enumerate(pair):
                key=idx+'/'+str(pos)
                rid,write=self.bind(key,'recipe',stamp,{'name':d['name']})
                if write:
                    self.c.execute("""INSERT INTO hub.recipe(id,name) VALUES(%s,%s)
                        ON CONFLICT(id) DO UPDATE SET name=excluded.name""",(rid,d['name']))
                vid,write=self.bind(key,'recipe_version',stamp,d)
                if write:
                    self.c.execute("""INSERT INTO hub.recipe_version
                        (id,recipe_id,version,servings,steps,image_ref,source_note) VALUES(%s,%s,1,%s,%s,%s,%s)
                        ON CONFLICT(id) DO UPDATE SET servings=excluded.servings,steps=excluded.steps,
                        image_ref=excluded.image_ref,source_note=excluded.source_note""",
                        (vid,rid,d['servings'],Jsonb(d['steps']),d['image'],d['note']))
                check(self.c.execute("""SELECT name,servings,steps,image_ref,source_note FROM hub.recipe r
                    JOIN hub.recipe_version v ON v.recipe_id=r.id WHERE r.id=%s AND v.id=%s""",
                    (rid,vid)).fetchone()==(d['name'],d['servings'],d['steps'],d['image'],d['note']))
                versions[key]=vid
                self.stats['recipes']+=1
        for key,row in meals(w):
            mid,write=self.bind(key,'menu_entry',stamp,row)
            links=[versions[k] for k in row['links']]
            if write:
                self.c.execute("""INSERT INTO hub.menu_entry(id,meal_date,slot,title) VALUES (%s,%s,%s,%s)
                    ON CONFLICT(id) DO UPDATE SET title=excluded.title""",(mid,row['date'],row['slot'],row['title']))
                self.c.execute('DELETE FROM hub.menu_recipe WHERE menu_id=%s',(mid,))
                for j,vid in enumerate(links):
                    self.c.execute('INSERT INTO hub.menu_recipe VALUES(%s,%s,%s)',(mid,vid,j))
            check(self.c.execute('SELECT meal_date,slot,title FROM hub.menu_entry WHERE id=%s',(mid,)).fetchone()
                  ==(dt.date.fromisoformat(row['date']),row['slot'],row['title']))
            check([t[0] for t in self.c.execute('SELECT version_id FROM hub.menu_recipe WHERE menu_id=%s ORDER BY position',(mid,))]==links)
            self.stats['menus']+=1
            self.stats['links']+=len(links)
        self.finish(stamp)

    def run(self,data):
        check(self.c.execute("SELECT pg_try_advisory_xact_lock(520052)").fetchone()[0])
        self.stock(data['inventory'])
        self.week(data['week'])
        return self.stats


def main():
    db=os.environ.get('HUB_DB','familyhub')
    check(re.fullmatch('familyhub(?:_test_[a-f0-9]{12})?',db))
    data=json.load(sys.stdin)
    with psycopg.connect(dbname=db,user='hub_app',host='/var/run/postgresql') as c:
        stats=Sync(c).run(data)
    print(json.dumps(stats))


if __name__=='__main__':
    try:
        main()
    except Exception as exc:
        sys.exit('Import rolled back: '+type(exc).__name__)
