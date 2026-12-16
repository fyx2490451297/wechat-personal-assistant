"""Read only configured inventory and menu pages. stdout is a private pipe."""
import datetime as dt
import json
from pathlib import Path
import re
import sys
import time
import urllib.request
from uuid import UUID

ROOT=Path('/var/lib/menusync')
UNITS={'克':'g','毫升':'ml','枚':'egg','个':'piece'}


def require(ok):
    if not ok:
        raise ValueError('Notion source layout or consistency check failed')


def text(parts):
    return ''.join(p['plain_text'] for p in parts).strip()


def label(block):
    return text(block[block['type']].get('rich_text',[]))


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args):
        return None


class Reader:
    def __init__(self):
        self.key=(ROOT/'key').read_text().strip()
        self.http=urllib.request.build_opener(NoRedirect)

    def request(self,path,body=None):
        time.sleep(.36)
        req=urllib.request.Request('https://api.notion.com/v1/'+path,
            None if body is None else json.dumps(body).encode(),
            headers={'Notion-Version':'2025-09-03','Authorization':'Bearer '+self.key,
                     'Content-Type':'application/json'})
        with self.http.open(req,timeout=15) as res:
            return json.load(res)

    def all(self,path,query=False):
        cursor=None
        out=[]
        for _ in range(100):
            body={'page_size':100}
            if cursor:
                body['start_cursor']=cursor
            res=self.request(path,body) if query else self.request(path+'?'+urllib.parse.urlencode(body))
            out.extend(res['results'])
            if not res['has_more']:
                return out
            cursor=res['next_cursor']
            require(cursor)
        raise ValueError('Pagination limit')

    def children(self,key):
        return self.all('blocks/'+str(UUID(key))+'/children')

    def table(self,b):
        return [[text(cell) for cell in r['table_row']['cells']] for r in self.children(b['id'])]

    def inventory(self):
        source=str(UUID((ROOT/'inventory-source').read_text().strip()))
        items=[]
        for row in self.all('data_sources/'+source+'/query',True):
            require(row['parent']['data_source_id']==source and not row.get('in_trash'))
            p=row['properties']
            date=(p['盘点日期']['date'] or {}).get('start')
            name=text(p['食材']['title'])
            unit=p['单位']['select']['name']
            require(name and unit in UNITS)
            items.append(dict(id=row['id'],edited=row['last_edited_time'],name=name,unit=unit,
                qty=p['余量']['number'],floor=p['补货线']['number'],staple=p['常备']['checkbox'],
                counted=date,note=text(p['备注']['rich_text'])))
        require(items and len({r['id'] for r in items})==len(items))
        return dict(source=source,items=items)

    def week(self,page):
        header=self.request('pages/'+page)
        require(not header.get('archived') and not header.get('in_trash'))
        title=text(header['properties']['title']['title'])
        blocks=self.children(page)
        tables=[b for b in blocks if b['type']=='table']
        grid=self.table(tables[0])
        start=validate_grid(title,grid)
        rows={row[0]:row[1:] for row in grid[1:]}
        info=dict(id=page,edited=header['last_edited_time'],title=title,start=start,
                  grid=grid,notes=[label(b) for b in blocks if b['type']=='paragraph' and
                                  re.match('早餐|周二到周五|怎么盛饭',label(b))],
                  nutrition=self.table(tables[1]) if len(tables)>1 else [])
        recipes={}
        card=ROOT/'recipe-cards'/page
        if card.exists():
            image=json.loads(card.read_text())
            toggle=next(b for b in blocks if b['type']=='toggle' and '做法' in label(b))
            b=next(b for b in self.children(toggle['id']) if b['type']=='image')
            require((b['id'],b['last_edited_time'])==(image['block'],image['edited']))
            info['card']={k:image[k] for k in ('block','edited','sha256','note')}
            require(len(image['dinners'])==4)
            for i,pair in enumerate(image['dinners']):
                require('＋'.join(p[0] for p in pair)==rows['晚餐'][i])
                recipes[str(i)]=[dict(name=n,steps=s,note=image['note'],image='notion:'+b['id'],
                                      servings=None) for n,s in pair]
        # The text layout explicitly assigns steps 1-2 to the second dish and 3 to the first.
        for idx,b in enumerate(blocks):
            if b['type']=='heading_2' and label(b).startswith('周五自己做'):
                dinner=rows['晚餐'][4]
                require(label(b).endswith(dinner))
                names=dinner.split('＋')
                steps=[]
                for child in blocks[idx+2:]:
                    if child['type']!='numbered_list_item':
                        break
                    steps.append(label(child))
                note=label(blocks[idx+1])
                require(len(names)==2 and len(steps)==3 and '虾' in names[0] and '虾' in steps[2]
                        and '番茄' in names[1] and all('番茄' in s for s in steps[:2]))
                recipes['4']=[dict(name=n,steps=s,note=note,image=None,
                                    servings=1 if note.startswith('一人份') else None)
                              for n,s in zip(names,[steps[2:],steps[:2]])]
        info['recipes']=recipes
        require(self.request('pages/'+page)['last_edited_time']==info['edited'])
        return info


def validate_grid(title,grid):
    start,end=map(dt.date.fromisoformat,re.findall(r'\d{4}-\d\d-\d\d',title))
    require(start.weekday()==0 and (end-start).days==6 and grid[0][0]=='餐次')
    require(all(len(r)==8 for r in grid) and len(set(r[0] for r in grid))==len(grid))
    require({'早餐','午餐','晚餐'}<={r[0] for r in grid})
    for i,s in enumerate(grid[0][1:]):
        require('周'+'一二三四五六日'[i] in s and re.findall(r'\d+',s)==[str((start+dt.timedelta(days=i)).day)])
    return start.isoformat()


if __name__=='__main__':
    reader=Reader()
    page=UUID((ROOT/'page').read_text().strip()).hex
    try:
        result=dict(week=reader.week(page),inventory=reader.inventory())
        json.dump(result,sys.stdout,ensure_ascii=False,allow_nan=False)
    except Exception as exc:
        sys.exit('Notion read stopped: '+type(exc).__name__)
