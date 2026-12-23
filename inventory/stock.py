"""Shared Notion inventory. Single writer, explicit confirmation, no generic API."""
import datetime as dt
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import re
import secrets
import socket
import socketserver
import sqlite3
import runpy
import time
import unicodedata
import urllib.request
import uuid

PLANNER = runpy.run_path(str(Path(__file__).with_name('planner.py')))

ROOT = Path('/var/lib/menusync')
STATE = Path('/var/lib/wechat-inventory')
SOCKET = '/run/wechat-inventory/control'
HELP = ('按菜谱发「做饭 菜名 2人」，详见「做饭帮助」。\n查「家庭库存」「鸡蛋还有多少」「补货清单」「库存流水」。\n'
        '「鸡蛋还剩8个」「鸡蛋吃完了」「今天多用了2个鸡蛋」「扔掉了1个鸡蛋」。\n'
        '「盘点冰箱」「查看鸡蛋消耗记录」「鸡蛋库存流水」「撤销上次库存操作」。\n'
        '「买了」「又买了」按现货入库，未送达请改发「在途」。\n'
        '发「盘点大米650克」「入库大米1公斤」「消耗鸡蛋2枚」「报损鸡蛋1枚」。\n'
        '「在途鸡蛋10枚」登记未收货，「收货鸡蛋5枚」从在途转入。'
        '「预留大米500克」设总计划量，填0解除。\n'
        '「做饭 晚餐 大米150克、鸡蛋2枚」同一天同锅名只扣一次。'
        '按提示发「确认库存 编号」或「取消库存 编号」。')
ACTIONS = '补扣|盘点|入库|消耗|报损|在途|收货|取消在途|预留|做饭|出库|收到|用掉|用完|买了|又买了|家里还有'
SCALE = {'千克':1000, '公斤':1000, 'kg':1000, '斤':500, '升':1000, 'l':1000}
BASE = {**dict.fromkeys(('g','克','公斤','千克','kg','斤'),'克'),
        **dict.fromkeys(('毫升','ml','升','l'),'毫升'),'个':'个','枚':'枚'}
ALIASES = {'白米':'大米','白大米':'大米','油':'食用油','糙米':'三色糙米'}
CN = dt.timezone(dt.timedelta(hours=8))


class Reject(Exception):
    pass


def check(ok, message):
    if not ok:
        raise Reject(message)


def today():
    return str(dt.datetime.now(CN).date())


def fmt(n, unit):
    return '未盘点' if n is None else f'{n/1000:.3f}'.rstrip('0').rstrip('.')+unit


def fixed(value):
    if value is None:
        return None
    v = Decimal(str(value))*1000
    check(v.is_finite() and 0 <= v <= 10**12 and v == int(v), '数量异常，最多保留三位小数。')
    return int(v)


def find(rows, name):
    name = ALIASES.get(name, name)
    matches = [r for r in rows if r['name']==name]
    if not matches:
        matches = [r for r in rows if name in r['name']]
    check(matches, '库存表没有这项食材，请先在 Notion 建立食材和单位。')
    check(len(matches)==1, '请写明食材全名：'+'、'.join(r['name'] for r in matches[:8]))
    return matches[0]


def parse_item(rows, part):
    m = re.fullmatch(r'([^\d,、:;+-]+?)(\d+(?:\.\d+)?)(公斤|千克|斤|克|kg|g|毫升|升|ml|l|枚|个)',part)
    if not m:
        m = re.fullmatch(r'(\d+(?:\.\d+)?)(公斤|千克|斤|克|kg|g|毫升|升|ml|l|枚|个)([^\d,、:;+-]+)',part)
        check(m, '请写清食材、数量和单位，例如「盘点大米650克」。')
        num, unit, name = m.groups()
    else:
        name, num, unit = m.groups()
    r = find(rows,name)
    base = BASE[unit]
    if r['name']=='鸡蛋' and unit=='个':
        base = '枚'
    check(base==r['unit'], '请用'+r['unit']+'登记'+r['name']+'，不自动折算重量、体积或件数。')
    amount = fixed(Decimal(num)*SCALE.get(unit,1))
    check(base not in ('个','枚') or amount%1000==0,'件数须为整数。')
    return r, amount


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Notion:
    def __init__(self):
        self.source = str(uuid.UUID((ROOT/'inventory-source').read_text().strip()))
        self.key = (ROOT/'key').read_text().strip()
        self.http = urllib.request.build_opener(NoRedirect)
        self.last = 0

    def request(self, path, method='GET', data=None):
        time.sleep(max(0, self.last+.36-time.monotonic()))
        self.last = time.monotonic()
        req = urllib.request.Request('https://api.notion.com/v1/'+path,
            None if data is None else json.dumps(data).encode(),method=method,
            headers={'Authorization':'Bearer '+self.key,'Notion-Version':'2025-09-03',
                     'Content-Type':'application/json'})
        with self.http.open(req,timeout=9) as res:
            return json.load(res)

    def row(self, page):
        check(not page.get('archived') and not page.get('in_trash') and
              page['parent'].get('data_source_id')==self.source,'食材已移出库存，请重新查询。')
        p = page['properties']
        name = ''.join(v['plain_text'] for v in p['食材']['title']).strip()
        unit = (p['单位']['select'] or {}).get('name')
        check(name and unit in ('克','毫升','枚','个'), '请先在库存表补齐食材名及单位。')
        return dict(id=str(uuid.UUID(page['id'])),name=name,unit=unit,
                    qty=fixed(p['余量']['number']),version=page['last_edited_time'],
                    date=(p['盘点日期']['date'] or {}).get('start'),
                    floor=fixed(p['补货线']['number']))

    def rows(self):
        result, body = [], {'page_size':100}
        while True:
            page = self.request('data_sources/'+self.source+'/query','POST',body)
            result.extend(self.row(r) for r in page['results'])
            if not page['has_more']:
                return result
            body['start_cursor'] = page['next_cursor']

    def get(self, item):
        return self.row(self.request('pages/'+str(uuid.UUID(item))))

    def update(self, item, qty, date, change_date):
        props = {'余量':{'number':None if qty is None else qty/1000}}
        if change_date:
            props['盘点日期'] = {'date':{'start':date} if date else None}
        self.request('pages/'+str(uuid.UUID(item)),'PATCH',{'properties':props})


def line(r, incoming, reserved, short=False):
    q, u = r['qty'], r['unit']
    floor = r['floor'] or 0
    need = None if q is None else max(0, reserved+floor-q-incoming)
    if short and need==0 and not incoming and not reserved:
        return ''
    text = r['name']+' '+fmt(q,u)
    if reserved:
        text += '，预留'+fmt(reserved,u)
    if incoming:
        text += '，在途'+fmt(incoming,u)
    if r['floor'] is not None:
        text += '，补货线'+fmt(floor,u)
    if need:
        text += '，缺'+fmt(need,u)
    if not short and r['date']:
        text += ' · 盘点'+r['date'][:10]
    return text


def recipe_plan(name,path='/run/familyhub-recipes/control'):
    with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as client:
        client.settimeout(5)
        client.connect(path)
        client.sendall((json.dumps({'cooking':name})+'\n').encode())
        with client.makefile('rb') as f:
            plan=json.loads(f.readline(64000))
    if isinstance(plan,str):
        raise Reject(plan)
    return plan


def parse_cook(text):
    fields=[s.strip() for s in text.split('|')]
    m=re.fullmatch(r'做饭[\s:]+(?:菜谱\s+)?(\S+)\s+([1-9]\d?)(?:人份|人|份)(?:\s+#([\w-]{1,20}))?',fields[0])
    check(m,'请发「做饭 菜名 2人」，第二锅加「 #第二锅」。')
    name,people,batch=m.groups()
    pot=today()+'-'+name.lower()+('#'+batch.lower() if batch else '')
    fixes={}
    for field in fields[1:]:
        pair=re.fullmatch(r'([1-9]\d?)\s*=\s*(.+)',field)
        check(pair and int(pair[1]) not in fixes,'实耗修正格式：｜1=大米180克｜2=鸡蛋3枚')
        fixes[int(pair[1])]=pair[2].strip()
    return name,int(people),pot,fixes


def cook_line(rows,item,n,people,portions,fix):
    label,unit=item['label'],item['unit']
    value=Decimal(item['quantity'])*people/portions
    rounded=value.quantize(Decimal('0.001'))
    actual=label
    explicit=False
    if fix:
        m=re.fullmatch(r'([^\d,+;=、]*?)\s*(\d+(?:\.\d+)?)\s*(kg|g|ml|l|千克|公斤|克|斤|升|毫升|个|枚)',fix,re.I)
        check(m,'请写实用量，例如 '+str(n)+'=鸡蛋3枚。')
        explicit=bool(m[1].strip())
        actual=m[1].strip() or label
        u=m[3].lower()
        rounded=Decimal(m[2])*SCALE.get(u,1)
        unit=BASE[u]
    matches=[r for r in rows if r['name']==actual]
    if not matches and not explicit:
        matches=[r for r in rows if r['name'] in item['names']]
    check(matches,actual+'未匹配库存，请指定库存全名或先在 Notion 建行。')
    check(len(matches)==1,'库存名称有歧义，请指定唯一全名。')
    r=matches[0]
    if r['name']=='鸡蛋' and unit=='个':
        unit='枚'
    check(unit==r['unit'],'库存单位是'+r['unit']+'，请填写实际用量。')
    amount=fixed(rounded)
    check(amount,'用量过小或为零，请核实实耗。')
    check(unit not in ('个','枚') or (amount%1000==0 and (fix or value==rounded)),
          '件数非整数，请填写实际件数。')
    return r,amount


class Inventory:
    def __init__(self, path, api):
        self.api = api
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
        CREATE TABLE IF NOT EXISTS event(
          code TEXT PRIMARY KEY,actor TEXT,mid TEXT,created INTEGER,action TEXT,
          pot TEXT,state TEXT,detail TEXT,UNIQUE(actor,mid));
        CREATE TABLE IF NOT EXISTS execution(
          code TEXT PRIMARY KEY, started INTEGER);
        CREATE TABLE IF NOT EXISTS item(
          id TEXT PRIMARY KEY,incoming INTEGER DEFAULT 0,reserved INTEGER DEFAULT 0,
          revision INTEGER DEFAULT 0,locked TEXT);
        """)

    def event(self, code):
        return self.db.execute('SELECT * FROM event WHERE code=?',(code,)).fetchone()

    def item(self, key):
        return self.db.execute('SELECT * FROM item WHERE id=?',(key,)).fetchone() or dict(
            incoming=0,reserved=0,revision=0,locked=None)

    def show(self, rows, short=False):
        result = []
        for r in sorted(rows,key=lambda x:x['name']):
            v = self.item(r['id'])
            s = line(r,v['incoming'],v['reserved'],short)
            if v['locked']:
                s = (s or r['name'])+' 待核对 '+v['locked']
            if s:
                result.append(s)
        return ('补货试算（在途按能及时送达计算）' if short else '家庭库存 · Notion')+'\n'+(
            '\n'.join(result) or '暂无已知缺口。')+'\n按已登记预留和补货线计算，未盘点不当作零。'

    def pot_free(self, pot):
        if pot:
            check(not self.db.execute("""SELECT 1 FROM event WHERE pot=?
                  AND state IN ('完成','执行中','待核对','部分完成')""",(pot,)).fetchone(),
                  '同一天这锅已处理或待核对，不再扣减。')

    def change(self, r, n, action):
        v = self.item(r['id'])
        check(not v['locked'],'此项待核对，请查「库存流水」。')
        before = r['qty']
        qty, inc, reserve, date = before,v['incoming'],v['reserved'],r['date']
        check(n or action in ('盘点','预留'),'请填写正数量。')
        if action=='盘点':
            qty,date = n,today()
        elif action=='在途':
            inc += n
        elif action=='取消在途':
            inc -= n
        elif action=='预留':
            reserve = n
        else:
            check(before is not None,r['name']+'尚未盘点，请先盘点实存。')
            if action in ('入库','收货'):
                qty += n
                if action=='收货':
                    inc -= n
                else:
                    check(not inc,'有在途数量，请用「收货」或先取消在途，避免重复入库。')
            else:
                qty -= n
                if action in ('做饭','消耗','补扣'):
                    reserve = max(0,reserve-n)
        check(inc>=0,'在途不足，无在途的现货请用「入库」。')
        check(qty is None or qty>=0,'实存不足，未扣减，请先盘点。')
        check(max(qty or 0,inc,reserve)<=10**12,'超出数量范围。')
        return dict(row=r,revision=v['revision'],qty=qty,date=date,inc=inc,reserve=reserve,
                    oldinc=v['incoming'],oldreserve=v['reserved'],status='未执行')

    def describe(self, x):
        r = x['row']
        u = r['unit']
        s = r['name']+' '+fmt(r['qty'],u)+' → '+fmt(x['qty'],u)
        for label,a,b in [('在途',x['oldinc'],x['inc']),('预留',x['oldreserve'],x['reserve'])]:
            if a!=b:
                s += '，'+label+fmt(a,u)+' → '+fmt(b,u)
        return s

    def preview(self, actor, mid, action, changes, pot=None, replace_code=None):
        self.pot_free(pot)
        code = secrets.token_hex(4)
        with self.db:
            self.db.execute("UPDATE event SET state='过期',detail='[]' WHERE state='草稿' AND created<=?",(int(time.time())-600,))
            if replace_code:
                updated=self.db.execute("""UPDATE event SET state='取消' WHERE actor=? AND code=?
                                         AND action='图片入库' AND state='草稿'""",(actor,replace_code))
                check(updated.rowcount==1,'原图片草稿已失效，未合并。请核对库存流水。')
            if changes[0].get('recipe'):
                self.db.execute("""UPDATE event SET state='取消' WHERE actor=? AND pot=? AND state='草稿'
                                AND action LIKE '做饭 %'""",(actor,pot))
            self.db.execute('INSERT INTO event VALUES(?,?,?,?,?,?,?,?)',
                (code,actor,mid,int(time.time()),action,pot,'草稿',json.dumps(changes)))
        return (action+'草稿 '+code+(' · '+pot if pot else '')+'\n'+
                '\n'.join(map(self.describe,changes))+
                '\n10分钟内发「确认库存 '+code+'」或「取消库存 '+code+'」。尚未执行。')

    def current(self, x):
        r = x['row']
        v = self.item(r['id'])
        return not v['locked'] and v['revision']==x['revision'] and self.api.get(r['id'])==r

    def save(self, code, state, changes):
        # Draft order need not match confirmation order. Reconciliation keeps the original order.
        if state=='执行中':
            self.db.execute('INSERT OR IGNORE INTO execution VALUES (?,?)',(code,int(time.time())))
        self.db.execute('UPDATE event SET state=?,detail=? WHERE code=?',
                        (state,json.dumps(changes),code))

    def settle(self, code, x, after):
        r = x['row']
        x['status']='完成'
        x['after']=after
        self.db.execute("""UPDATE item SET incoming=?,reserved=?,revision=revision+1,
                          locked=NULL WHERE id=? AND locked=?""",
                        (x['inc'],x['reserve'],r['id'],code))

    def validate_after(self, x, after):
        r = x['row']
        return (all(after[k]==r[k] for k in ('id','unit','name')) and
                after['qty']==x['qty'] and after['date']==x['date'])

    def report(self, e):
        return e['code']+' '+e['action']+(' · '+e['pot'] if e['pot'] else '')+' · '+e['state']+'\n'+'\n'.join(
            self.describe(x)+' ['+x['status']+']' for x in json.loads(e['detail']))

    def finish(self, code, changes):
        statuses = [x['status'] for x in changes]
        state = ('待核对' if '待核对' in statuses else '完成' if all(s=='完成' for s in statuses)
                 else '部分完成' if '完成' in statuses else '冲突')
        with self.db:
            self.save(code,state,changes)
        return self.report(self.event(code))+('。请发「核对库存 '+code+'」，若仍待核对，先人工检查 Notion，勿重发。' if state=='待核对' else '')

    def confirm(self, e):
        code = e['code']
        if e['state']!='草稿':
            return self.report(e)+'\n未重复执行。'
        check(0<=time.time()-e['created']<600 and (not e['pot'] or e['pot'].startswith(today())),
              '草稿已过期，请重新预览。')
        self.pot_free(e['pot'])
        changes = json.loads(e['detail'])
        recipe=changes[0].get('recipe')
        if recipe:
            fresh=recipe_plan(recipe['name'])
            check(fresh['vid']==recipe['vid'] and fresh['items']==recipe['items'],
                  '菜谱版本或食材对照已变动，请重新预览，未扣库存。')
        if not all(self.current(x) for x in changes):
            with self.db:
                self.save(code,'冲突',changes)
            return '库存或预留已变动，未执行，请重新预览。'
        for x in changes:
            r = x['row']
            key = r['id']
            if len(changes)>1:
                try:
                    if not self.current(x):
                        x['status']='原值已变，未执行'
                        break
                except Exception:
                    break
            with self.db:
                self.db.execute('INSERT OR IGNORE INTO item(id) VALUES(?)',(key,))
                self.db.execute('UPDATE item SET locked=? WHERE id=?',(code,key))
                x['status']='待核对'
                self.save(code,'执行中',changes)
            after = r
            if x['qty']!=r['qty'] or x['date']!=r['date']:
                try:
                    self.api.update(key,x['qty'],x['date'],x['date']!=r['date'])
                except Exception:
                    pass  # A lost response is not proof that the PATCH failed.
                try:
                    after = self.api.get(key)
                    if not self.validate_after(x,after):
                        break
                except Exception:
                    break
            with self.db:
                self.settle(code,x,after)
                self.save(code,'执行中',changes)
        return self.finish(code,changes)

    def reconcile(self, e):
        if e['state'] not in ('待核对','执行中'):
            return self.report(e)
        changes = json.loads(e['detail'])
        for x in changes:
            if x['status']=='待核对':
                after = self.api.get(x['row']['id'])
                if self.validate_after(x,after):
                    with self.db:
                        self.settle(e['code'],x,after)
                        self.save(e['code'],'执行中',changes)
        return self.finish(e['code'],changes)

    def undo(self, actor, mid, e):
        check(e['state'] in ('完成','部分完成'),'只能冲销已完成的变动。')
        changes = []
        for x in json.loads(e['detail']):
            if x['status']!='完成':
                continue
            r = x['after']
            v = self.item(r['id'])
            check(v['revision']==x['revision']+1 and not v['locked'] and self.api.get(r['id'])==r,
                  '已有后续变更，不能冲销，请盘点。')
            changes.append(dict(row=r,revision=v['revision'],qty=x['row']['qty'],date=x['row']['date'],
                inc=x['oldinc'],reserve=x['oldreserve'],oldinc=x['inc'],oldreserve=x['reserve'],status='未执行'))
        return self.preview(actor,mid,'冲销 '+e['code'],changes)

    def cook(self,actor,mid,text):
        name,people,pot,fixes=parse_cook(text)
        self.pot_free(pot)
        plan=recipe_plan(name)
        items=plan['items']
        check(not fixes or max(fixes)<=len(items),'修正序号超出菜谱食材范围。')
        rows=self.api.rows()
        title=f"{name} v{plan['version']} · {people}人 · 原方{plan['portions']}份"
        lines=[title,'按原方折算，确认前请核对整锅实际生重，含便当份数。']
        groups={}
        problems=[]
        for n,item in enumerate(items,1):
            base=Decimal(plan['portions'])
            value=Decimal(item['quantity'])*people/base
            label=item['label']
            display=format(value,'.3f').rstrip('0').rstrip('.')
            if value!=Decimal(display):
                display='约'+display if display!='0' else '<0.001'
            desc=f"{n}. {label} {display}{item['unit']}"
            try:
                r,amount=cook_line(rows,item,n,people,base,fixes.get(n))
                if n in fixes or r['name']!=label or value!=Decimal(amount)/1000:
                    desc+=' → 实扣 '+r['name']+fmt(amount,r['unit'])
                group=groups.setdefault(r['id'],[r,0])
                group[1]+=amount
                lines.append(desc)
            except Reject as exc:
                lines.append(desc+' · '+str(exc))
                problems.append(n)
        changes=[]
        for r,amount in groups.values():
            if r['qty'] is None:
                problems.append(r['name'])
                lines.append(r['name']+'未盘点，请先盘点实存。')
            elif amount>r['qty']:
                problems.append(r['name'])
                lines.append(r['name']+'实存'+fmt(r['qty'],r['unit'])+'，缺'+fmt(amount-r['qty'],r['unit']))
            else:
                changes.append(self.change(r,amount,'做饭'))
        lines.append('实耗有变化请重新发送原指令，末尾加「｜序号=库存全名和数量」，如「｜1=大米180克」。')
        if problems:
            return '\n'.join(lines+['未生成草稿，整锅未扣。'])
        changes[0]['recipe']=dict(name=name,vid=plan['vid'],version=plan['version'],people=people,
                                  items=items,fixes=fixes)
        lines.append(self.preview(actor,mid,'做饭 '+title,changes,pot))
        return '\n'.join(lines)

    def recent(self, actor=None):
        return self.db.execute("""
            SELECT e.*,coalesce(t.started,e.created) AS stamp
            FROM event e LEFT JOIN execution t ON e.code=t.code
            WHERE e.state IN ('完成','部分完成','待核对','执行中')
              AND (? IS NULL OR e.actor=?)
            ORDER BY t.rowid DESC,e.rowid DESC""",(actor,actor))

    def history(self, row=None, consumption=False):
        results=[]
        for e in self.recent():
            if row:
                if consumption and e['action'].split()[0] not in ('做饭','消耗','补扣'):
                    continue
                detail=[x for x in json.loads(e['detail']) if x['row']['id']==row['id']
                        and x['status'] in ('完成','待核对')]
                if not detail:
                    continue
                e=dict(e,detail=json.dumps(detail))
            stamp=dt.datetime.fromtimestamp(e['stamp'],CN).strftime('%m-%d %H:%M ')
            results.append(stamp+e['actor']+' '+self.report(e))
            if len(results)==6:
                break
        title='最近6笔消耗原始记录（冲销另见库存流水）' if consumption else '最近6笔库存流水'
        return title+'\n'+('\n'.join(results) or '暂无记录。')

    def undo_last(self, actor, mid):
        e=next(self.recent(actor),None)
        check(e,'没有本人可撤销的库存操作。')
        check(self.db.execute('SELECT 1 FROM execution WHERE code=?',(e['code'],)).fetchone(),
              '旧流水没有确认顺序，请用「撤销库存 编号」。')
        check(not e['action'].startswith('冲销'),'上次操作已是冲销，请按编号选择。')
        return '撤销本人上次操作 '+e['action']+'\n'+self.undo(actor,mid,e)

    def image_preview(self,actor,mid,body):
        replace_code=None
        if body.startswith('合并'):
            match=re.fullmatch(r'合并([0-9a-f]{8}):(入库.+)',body)
            check(match,'合并图片格式有误。')
            replace_code,body=match.groups()
        parts=body.split(';')
        check(1<=len(parts)<=12,'图片最多十二项。')
        mode=body[:2]
        check(mode in ('在途','入库'),'图片仅支持在途或入库。')
        rows=self.api.rows()
        totals={}
        skipped=[]
        for part in parts:
            check(part.startswith(mode),'请分开登记在途和已到家的商品。')
            try:
                row,n=parse_item(rows,part[2:])
                key=row['id']
                if key not in totals:
                    totals[key]=[row,0]
                totals[key][1]+=n
            except Reject:
                skipped.append(part[2:]+'（核对名称或单位）')
        changes=[]
        for row,n in totals.values():
            try:
                changes.append(self.change(row,n,mode))
            except Reject as err:
                skipped.append(row['name']+'（'+str(err)+'）')
        note='未纳入草稿：'+'、'.join(skipped)+'\n' if skipped else ''
        if not changes:
            return note+'没有可匹配的库存项，未记账。请核对库存表中的名称和计量单位。'
        return note+self.preview(actor,mid,'图片'+mode,changes,replace_code=replace_code)

    def batch(self,actor,mid,body):
        parts=body.split(';')
        check(1<=len(parts)<=6,'每次最多六项。')
        rows=self.api.rows()
        changes={}
        lines=[]
        for part in parts:
            m=re.fullmatch(r'(入库|消耗|报损|盘点)(.+)',part)
            check(m,'不支持的库存操作。')
            action=m[1]
            r,n=parse_item(rows,m[2])
            key=r['id']
            old=changes.get(key)
            if old:
                check(action!='盘点' and not old.get('counted'),'盘点和增减请分开发送。')
            before=r if not old else dict(r,qty=old['qty'])
            x=self.change(before,n,action)
            if old:
                x['row']=r
                x['reserve']=max(0,old['reserve']-(n if action=='消耗' else 0))
            x['counted']=action=='盘点'
            changes[key]=x
            lines.append(action+r['name']+fmt(n,r['unit']))
        return '、'.join(lines)+'\n'+self.preview(actor,mid,'组合库存',list(changes.values()))

    def handle(self, actor, mid, text):
        check(re.fullmatch(r'main|family-[a-z0-9]{2,24}',actor) and mid and len(mid)<=256,'缺少成员或消息标识。')
        q = re.sub(r'\s+','',unicodedata.normalize('NFKC',text)).lower().rstrip('。?!')
        check(0<len(q)<=300,'库存指令过长。')
        mid = hashlib.sha256(mid.encode()).hexdigest()
        old = self.db.execute('SELECT * FROM event WHERE actor=? AND mid=?',(actor,mid)).fetchone()
        if old:
            return '重复消息，未另建草稿。\n'+self.report(old)
        raw=unicodedata.normalize('NFKC',text).strip().rstrip('。?!')
        if q.startswith('库存图片:'):
            return self.image_preview(actor,mid,q.split(':',1)[1])
        if q.startswith('库存组合:'):
            return self.batch(actor,mid,q.split(':',1)[1])
        if raw.startswith(('改菜单:','确认菜单','取消菜单','撤销菜单')):
            edit=runpy.run_path(str(Path(__file__).with_name('menu_edit.py')))
            try:
                return edit['handle'](self.db,self.api,actor,mid,raw,today())
            except edit['MenuError'] as exc:
                return str(exc)
            except Exception:
                return '菜单服务异常，请核对 Notion 原表，勿重复操作。'
        if raw.startswith(PLANNER['COMMANDS']):
            return PLANNER['weekly'](self,raw,dt.date.fromisoformat(today()))
        if q=='做饭帮助':
            return ('做饭 菜名 2人\n核对用量后发「确认库存 编号」。同一天同菜名默认一锅，两人请用相同锅名。'
                    '\n第二锅另加「 #第二锅」。修正示例：做饭 菜名 2人｜1=大米180克｜2=鸡蛋2枚'
                    '\n便当已计入整锅份数，发「做饭 便当 原编号」只查询，不再扣。')
        packed=re.fullmatch(r'做饭\s+便当\s+([a-fA-F0-9]{8})',raw)
        if packed:
            e=self.event(packed[1].lower())
            check(e and e['pot'] and e['state']=='完成','没有找到已完成的烹饪编号，未扣库存。')
            return '便当沿用原锅，不再扣料。\n'+self.report(e)
        if re.match(r'做饭[\s:]+(?:菜谱\s+)?\S+\s+\d+(?:人|份)',raw):
            return self.cook(actor,mid,raw)
        if q=='库存帮助':
            return HELP
        if q in ('撤销上次库存操作','撤销上一次库存操作','撤销上次库存'):
            return self.undo_last(actor,mid)
        if q in ('库存流水','查看库存流水','查询库存流水'):
            return self.history()
        manual = re.fullmatch(r'保留现存库存[:#]?([a-f0-9]{8})',q)
        if manual:
            e = self.event(manual[1])
            check(e and e['actor']==actor and e['state']=='待核对','请先核对本人库存流水。')
            changes=json.loads(e['detail'])
            for x in changes:
                if x['status']=='待核对':
                    actual=self.api.get(x['row']['id'])
                    if self.validate_after(x,actual):
                        return self.reconcile(e)
                    with self.db:
                        self.db.execute('UPDATE item SET revision=revision+1,locked=NULL WHERE id=? AND locked=?',
                                        (actual['id'],e['code']))
                        x['status']='人工保留实存，未调整在途和预留'
                        self.save(e['code'],'执行中',changes)
            return self.finish(e['code'],changes)
        m = re.fullmatch(r'(确认|取消|冲销|撤销|核对)库存[:#]?([a-f0-9]{8})',q)
        if m:
            cmd,code = m.groups()
            e = self.event(code)
            check(e and e['actor']==actor,'找不到你本人的库存编号。')
            if cmd=='确认':
                return self.confirm(e)
            if cmd=='核对':
                result=self.reconcile(e)
                if '待核对' in result:
                    result+='\n如确认保留 Notion 现存且不调整本项在途、预留，可发「保留现存库存 '+code+'」解除暂停。'
                return result
            if cmd=='取消':
                check(e['state']=='草稿','只能取消尚未执行的草稿。')
                with self.db:
                    self.db.execute("UPDATE event SET state='取消' WHERE code=?",(code,))
                return '已取消 '+code
            return self.undo(actor,mid,e)
        if re.match(r'(确认|取消|冲销|撤销|核对)库存',q):
            return '请带上八位库存编号。'
        rows = self.api.rows()
        history=re.fullmatch(r'(?:查[看询]?)?(.+?)(?:的)?(消耗记录|库存流水|库存记录)',q)
        if history:
            return self.history(find(rows,history[1]),history[2]=='消耗记录')
        if q in ('盘点冰箱','盘点','库存盘点'):
            return (self.show(rows)+'\n请发「盘点冰箱 鸡蛋8个、大米650克」，每次最多6项。'
                    '只校准列出的实存，未列出的保持不变。')
        q=re.sub(r'^盘点冰箱[:]?','盘点',q)
        q=re.sub(r'^(?:今天)?(?:多用了|多用掉了)','补扣',q)
        q=re.sub(r'^(?:今天)?(?:扔掉了|扔了|丢掉了|丢了)','报损',q)
        q=re.sub(r'^今天(?=又?买了)','',q)
        empty=re.fullmatch(r'(?:家里)?([^,;、\d]+?)(?:吃完了|用完了)',q)
        if empty:
            r=find(rows,empty[1])
            return self.preview(actor,mid,'盘点清零',[self.change(r,0,'盘点')])
        if not q.startswith('盘点') and re.match(r'^(?:家里)?[^,;、\d]+?还剩\d',q):
            q='盘点'+re.sub(r'^家里','',q)
        if q.startswith('盘点'):
            q=re.sub(r'还剩(?=\d)','',q)
        if q in ('补货','补货清单','需要补货吗','缺什么','需要买什么','下周需要买什么'):
            return self.show(rows,True)
        if q in ('库存','库存查询','家庭库存','查库存','查看库存','查询库存','家里还有什么','家里有什么','食材库存','库存清单'):
            return self.show(rows)
        match = re.fullmatch(r'(?:家里)?(.+?)(?:(?:还有|还剩|剩|有)(?:多少|几)(?:克|个|枚|斤|公斤|毫升)?|库存多少|的库存|库存)',q)
        if match:
            return self.show([find(rows,match[1])])
        match = re.fullmatch(r'(?:查|查询|查看)?库存[:]?(.+)|(?:家里)?还有多少(.+)',q)
        if match:
            return self.show([find(rows,match[1] or match[2])])
        if re.fullmatch('(?:新增|添加)食材.*',q):
            return '新增品种请先在 Notion 家庭食材库存建行，填好食材和单位，再发「盘点…」。'
        m = re.fullmatch('('+ACTIONS+'):?(.+)',q)
        check(m,HELP)
        action, body = m.groups()
        action = {'家里还有':'盘点','收到':'入库','出库':'消耗','用掉':'消耗',
                  '又买了':'入库','买了':'入库'}.get(action,action)
        check(action!='用完','请使用「盘点食材名0克」明确实存为零。')
        pot = None
        if action=='做饭':
            raw = unicodedata.normalize('NFKC',text).strip()
            m = re.fullmatch(r'做饭[\s:]*([\w-]{1,24})[\s:]+(.+)',raw)
            check(m,'请给整锅取名，如「做饭 晚餐 大米150克、鸡蛋2枚」。')
            pot = today()+'-'+m[1].lower()
            body = re.sub(r'\s+','',m[2]).lower().rstrip('。')
        parts = re.split('[、,;]',body)
        check(1<=len(parts)<=6,'一次最多六项。')
        changes = [self.change(*parse_item(rows,part),action) for part in parts]
        check(len(set(x['row']['id'] for x in changes))==len(changes),'同种食材请合计后再发送。')
        preview=self.preview(actor,mid,action,changes,pot)
        if q.startswith(('买了','又买了')):
            return '按已到家入库。未送达请取消并改发「在途」。\n'+preview
        return preview


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        self.request.settimeout(4)
        try:
            data = json.loads(self.rfile.readline(4096))
            if 'friday' in data:
                start=dt.date.fromisoformat(data['friday'])
                check(start.weekday()==0,'需要周一')
                source,stock,saved=PLANNER['inputs'](self.server.inventory,start)
                for row in stock.values():
                    row['locked']=bool(row['locked'])
                answer=json.loads(json.dumps([source,stock,saved],default=str))
            else:
                answer = self.server.inventory.handle(data['actor'],data['mid'],data['text'])
        except Reject as exc:
            answer = str(exc)
        except Exception:
            answer = '库存服务暂不可用。若刚确认，请查库存流水，勿重复操作。'
        self.wfile.write(json.dumps(answer,ensure_ascii=False).encode())


if __name__=='__main__':
    Path(SOCKET).unlink(missing_ok=True)
    with socketserver.UnixStreamServer(SOCKET,Handler) as server:
        server.inventory = Inventory(STATE/'events.db',Notion())
        server.serve_forever()
