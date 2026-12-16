"""Friday planning. Only a scheduled run can publish or notify."""
from collections import defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal as D
import fcntl
import json
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
from zoneinfo import ZoneInfo

BASE = Path(__file__).resolve().parent
sys.path.insert(0,str(BASE if (BASE/'planner.py').exists() else BASE.parent/'inventory'))
from planner import options, bill, expand, num, DAYS

TZ = ZoneInfo('Asia/Shanghai')
ROOT = Path('/var/lib/home-ai-weekly')
MEMBERS = ('main','family-01')


def target(now):
    local = now.astimezone(TZ)
    if local.weekday()<4 or local.weekday()==4 and local.hour<12:
        return None
    return local.date()+timedelta(days=7-local.weekday())


def runtime_env():
    env=dict(os.environ,XDG_RUNTIME_DIR='/run/user/'+str(os.getuid()))
    try:
        lines=subprocess.check_output(['systemctl','--user','show-environment'],env=env,
            stderr=subprocess.DEVNULL,timeout=4,text=True).splitlines()
        for line in lines:
            key,_,value=line.partition('=')
            if key.lower() in ('https_proxy','http_proxy','no_proxy') and value:
                env[key]=value
    except (OSError,subprocess.SubprocessError):
        pass
    return env


def invoke(mode, content, actor=''):
    try:
        result=subprocess.run(['node',str(BASE/'provider.mjs'),mode,actor],input=content,env=runtime_env(),
            stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,timeout=105 if mode=='choose' else 36)
        return json.loads(result.stdout.strip().splitlines()[-1])
    except (OSError,IndexError,ValueError,subprocess.TimeoutExpired):
        return {'state':'uncertain'}


def snapshot(start):
    with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as client:
        client.settimeout(50)
        client.connect('/run/wechat-inventory/control')
        client.sendall((json.dumps({'friday':str(start)})+'\n').encode())
        with client.makefile('rb') as stream:
            data,stock,saved=json.loads(stream.readline(5000000))
    if not stock:
        raise ValueError('no stock')
    for row in stock.values():
        for k in ('qty','incoming','reserved','floor','target'):
            if row[k] is not None:
                row[k]=D(row[k])
        if row['expiry']:
            row['expiry']=date.fromisoformat(row['expiry'])
    return data,stock,saved


def propose(data,stock,recent,cfg,choose):
    pool=[]
    for name,dish in data['recipes'].items():
        names=[x[0] for x in dish['items']]
        terms=' '.join([name,dish['tags'],*names]+[a for x in dish['items'] for a in x[3]])
        pool.append(dict(name=name,terms=terms,items=names,tags=dish['tags'],known=True,
                         packed=dish['pack'] is not False and (dish['minutes'] or 0)<=60))
    for card in data['cards']:
        if not any(x['name']==card['name'] for x in pool):
            pool.append(dict(card,known=False))
    pool=[p for p in pool if not any(t in p['terms'] for t in cfg['avoid'])][:50]
    if not pool:
        raise ValueError('no eligible recipes')
    for i,p in enumerate(pool):
        p['id']=i
        p['on_hand']=[n for n,r in stock.items() if n in p['terms'] and not r['locked']
            and r['qty'] is not None and r['qty']>r['reserved']
            and (not r['expiry'] or r['expiry']>=cfg['start'])]
    payload=dict(candidates=[{k:v for k,v in p.items() if k!='terms'} for p in pool],
                 recent=recent, prefer=cfg['prefer'])
    answer=choose('choose',json.dumps(payload,ensure_ascii=False))
    valid=isinstance(answer,list) and len(answer)==5 and all(type(i) is int and 0<=i<len(pool) for i in answer)
    dinners=[]
    used=False
    for day in range(5):
        eligible=[p for p in pool if day==4 or p['packed']]
        if not eligible:
            dinners.append('待定')
            continue
        def score(p):
            name=p['name']
            return (name in dinners,name in dinners[-1:],not p['known'],
                    -sum(t in p['terms'] for t in cfg['prefer']),
                    valid and p['id']!=answer[day],recent.count(name),-len(p['on_hand']),p['id'])
        pick=min(eligible,key=score)
        used=used or valid and pick['id']==answer[day]
        dinners.append(pick['name'])
    template={r[0]:r[1:] for r in (data.get('template') or [])[1:]}
    grid=[['餐次']+list(DAYS),['早餐']+template.get('早餐',['待定']*7),
          ['午餐','食堂']+['前晚便当' if n!='待定' else '待定' for n in dinners[:4]]+['外食','待定'],
          ['晚餐']+dinners+['外食','待定']]
    return grid,'AI 辅助排餐' if used else '本地规则排餐'


def build(start,inputs,recent,parameters='',choose=invoke):
    data,stock,saved=inputs
    cfg=options('智能排餐 '+str(start)+parameters,start)
    grid=data['grid']
    if grid:
        mode='沿用已同步菜单'
    else:
        grid,mode=propose(data,stock,recent,cfg,choose)
    slots={r[0]:r[1:] for r in grid[1:]}
    needs=defaultdict(list)
    gaps=[]
    dinners=slots['晚餐']
    menu=[]
    for day,dinner in enumerate(dinners):
        lunch=slots['午餐'][day]
        if 1<=day<=4 and lunch==dinners[day-1] and lunch!='待定':
            lunch='前晚便当'
        menu.append('周'+DAYS[day]+' 早 '+slots['早餐'][day]+'｜午 '+lunch+'｜晚 '+dinner)
        if dinner in ('外食','待定'):
            continue
        if day>=5:
            gaps.append(dinner)
            continue
        for dish in dinner.replace('+','＋').split('＋'):
            if dish in data['recipes']:
                needs=expand(needs,day,data['recipes'][dish],3 if day<4 else 1,stock)
            else:
                gaps.append(dish)
    original=[]
    if data['grid'] and saved and saved['grid']==grid:
        covered=set(needs)
        for day,n,q,u in saved['needs']:
            if n not in covered:
                needs[n].append((day,D(str(q)),u))
            else:
                gaps.append(n+'（与原需求重叠）')
        original=saved['purchase']
    lines,cost,unknown,_,shortage=bill(needs,stock,cfg)
    check=[n for n,r in stock.items() if r['qty'] is None or r['locked']]
    missing=[s for s in lines if '周缺口' in s]
    unsure=[s for s in lines if '未建库存' in s or '单位不符' in s or '待盘点' in s]
    overview=['已知缺口 '+str(shortage)+' 种，待盘点或核对 '+str(len(check))+' 种']
    if check:
        overview.append('先盘点：'+'、'.join(check))
    overview+=missing+unsure
    if not missing:
        overview.append('已核算部分未发现确定缺口，仍需检查未完整登记的食材。')
    if gaps:
        overview.append('用量待补：'+'、'.join(dict.fromkeys(gaps)))
    if cost:
        overview.append('已报价缺口小计 ¥%.2f（不含配送和人工）'%cost)
    if cfg['budget'] is not None:
        overview.append('预算 ¥%.2f，'%cfg['budget']+('已知部分已超支' if cost>cfg['budget'] else '全周待核算'))
    overview.append('仅计有用量的工作日晚餐、便当和已核对的周需求。配方可能含建议量，未核实报价不计全周总价。')
    if any(r['incoming'] for r in stock.values()):
        overview.append('在途请核对到货日期，勿重复购买。')
    overview.extend(s for s in lines if s not in missing+unsure)
    if original:
        overview+=['原清单仅供参考，不叠加缺口，不代表实付或最新报价。']+original
    return dict(start=str(start),end=str(start+timedelta(days=6)),mode=mode,menu=menu,
                dinners=dinners,shopping=overview,created=datetime.now(TZ).isoformat(timespec='minutes'))


def message(plan):
    text=['家庭周计划 · '+plan['start']+' 至 '+plan['end'],plan['mode']+' · 草稿']
    text+=['周'+DAYS[i]+'晚 '+dish[:60] for i,dish in enumerate(plan['dinners'])]
    text+=['采购建议']+plan['shopping'][:4]
    return '\n'.join(text)[:930]+'\n发「周五菜单」查看七天安排，发「采购建议」看清单，或打开「家庭看板」。未扣库存、未下单。'


def archive(path):
    db=sqlite3.connect(path)
    db.executescript("""
        CREATE TABLE IF NOT EXISTS plans(start TEXT PRIMARY KEY, body TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS delivery(start TEXT, member TEXT, state TEXT,
            PRIMARY KEY(start,member));
    """)
    return db


def run(db,start,inputs=snapshot,choose=invoke,send=invoke,parameters='',root=ROOT,push=False):
    key=str(start)
    row=db.execute('SELECT body FROM plans WHERE start=?',(key,)).fetchone()
    if row:
        plan=json.loads(row[0])
    else:
        recent=[dish for (s,) in db.execute('SELECT body FROM plans WHERE start<? ORDER BY start DESC LIMIT 4',(key,))
                for dish in json.loads(s)['dinners']]
        plan=build(start,inputs(start),recent,parameters,choose)
        with db:
            db.execute('INSERT INTO plans VALUES(?,?)',(key,json.dumps(plan,ensure_ascii=False)))
    tmp=root/'latest.tmp'
    tmp.write_text(json.dumps(plan,ensure_ascii=False))
    tmp.replace(root/'latest.json')
    if not push:
        return plan
    for member in MEMBERS:
        with db:
            claimed=db.execute("INSERT OR IGNORE INTO delivery VALUES(?,?,'uncertain')",(key,member)).rowcount
        if not claimed:
            continue
        try:
            status=send('send',message(plan),member).get('state')
            if status not in ('accepted','submitted','unavailable','rejected'):
                status='uncertain'
        except Exception:
            status='uncertain'
        with db:
            db.execute('UPDATE delivery SET state=? WHERE start=? AND member=?',(status,key,member))
        print(key,member,status,flush=True)
    return plan


def main():
    now=datetime.now(TZ)
    # Optional household rules are scoped to one week, so quotes never roll forward.
    rules=ROOT/'rules'
    if sys.argv[1:]==['--scheduled']:
        start=target(now)
        if not start:
            print('Outside Friday noon to Sunday catch-up window')
            return
        with open(ROOT/'run.lock','a') as lock:
            fcntl.flock(lock,fcntl.LOCK_EX)
            file=rules/(str(start)+'.txt')
            params=file.read_text().strip() if file.exists() else ''
            plan=run(archive(ROOT/'weeks.db'),start,parameters=params,
                     push=os.environ.get('HOME_AI_PUSH')=='1')
    elif sys.argv[1:]==['--preview']:
        start=now.date()+timedelta(days=7-now.weekday())
        plan=build(start,snapshot(start),[])
        tmp=ROOT/'preview.tmp'
        tmp.write_text(json.dumps(dict(plan,preview=True),ensure_ascii=False))
        tmp.replace(ROOT/'preview.json')
        print(plan['start'],plan['mode'],'preview only')
        return
    elif sys.argv[1:]==['--check']:
        start=now.date()+timedelta(days=7-now.weekday())
        for day in [start,start+timedelta(days=7)]:
            plan=build(day,snapshot(day),[])
            print(plan['start'],plan['mode'],len(plan['menu']),len(plan['shopping']),len(message(plan)))
        return
    else:
        raise ValueError('use --scheduled or --check')
    print(plan['start'],plan['mode'],'archived')


if __name__=='__main__':
    try:
        main()
    except Exception as exc:
        sys.exit('Weekly plan failed: '+type(exc).__name__)
