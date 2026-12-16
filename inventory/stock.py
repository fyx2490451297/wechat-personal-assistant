"""Shared Notion inventory. Single writer, explicit confirmation, no generic API."""
import datetime as dt
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import re
import secrets
import socketserver
import sqlite3
import time
import unicodedata
import urllib.request
import uuid

ROOT = Path('/var/lib/menusync')
STATE = Path('/var/lib/wechat-inventory')
SOCKET = '/run/wechat-inventory/control'
HELP = ('查「家庭库存」「鸡蛋还有多少」「补货清单」「库存流水」。\n'
        '发「盘点大米650克」「入库大米1公斤」「消耗鸡蛋2枚」「报损鸡蛋1枚」。\n'
        '「在途鸡蛋10枚」登记未收货，「收货鸡蛋5枚」从在途转入。'
        '「预留大米500克」设总计划量，填0解除。\n'
        '「做饭 晚餐 大米150克、鸡蛋2枚」同一天同锅名只扣一次。'
        '按提示发「确认库存 编号」或「取消库存 编号」。')
ACTIONS = '盘点|入库|消耗|报损|在途|收货|取消在途|预留|做饭|出库|收到|用掉|用完|买了|又买了|家里还有'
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


class Inventory:
    def __init__(self, path, api):
        self.api = api
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
        CREATE TABLE IF NOT EXISTS event(
          code TEXT PRIMARY KEY,actor TEXT,mid TEXT,created INTEGER,action TEXT,
          pot TEXT,state TEXT,detail TEXT,UNIQUE(actor,mid));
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
                if action in ('做饭','消耗'):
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

    def preview(self, actor, mid, action, changes, pot=None):
        self.pot_free(pot)
        code = secrets.token_hex(4)
        with self.db:
            self.db.execute("UPDATE event SET state='过期',detail='[]' WHERE state='草稿' AND created<=?",(int(time.time())-600,))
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
        return e['code']+' '+e['action']+' · '+e['state']+'\n'+'\n'.join(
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

    def handle(self, actor, mid, text):
        check(re.fullmatch(r'main|family-[a-z0-9]{2,24}',actor) and mid and len(mid)<=256,'缺少成员或消息标识。')
        q = re.sub(r'\s+','',unicodedata.normalize('NFKC',text)).lower().rstrip('。?!')
        check(0<len(q)<=300,'库存指令过长。')
        mid = hashlib.sha256(mid.encode()).hexdigest()
        old = self.db.execute('SELECT * FROM event WHERE actor=? AND mid=?',(actor,mid)).fetchone()
        if old:
            return '重复消息，未另建草稿。\n'+self.report(old)
        if q=='库存帮助':
            return HELP
        if q=='库存流水':
            events = self.db.execute("""SELECT * FROM event WHERE state NOT IN ('草稿','取消','过期','冲突')
                   ORDER BY rowid DESC LIMIT 6""")
            return '\n'.join(dt.datetime.fromtimestamp(e['created'],CN).strftime('%m-%d %H:%M ')+
                             e['actor']+' '+self.report(e) for e in events) or '暂无库存流水。'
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
                  '又买了':'在途','买了':'在途'}.get(action,action)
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
        return self.preview(actor,mid,action,changes,pot)


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        self.request.settimeout(4)
        try:
            data = json.loads(self.rfile.readline(4096))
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
