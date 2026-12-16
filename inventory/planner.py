"""Read-only weekly plans. Quantities are Decimal in the stock unit."""
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal as D, ROUND_CEILING
import json
from pathlib import Path
import re
import socket

DAYS='一二三四五六日'
HELP="""智能排餐 / 下周采购：优先保留已同步的周菜单。
重新排餐：用有份量的家庭菜谱另拟工作日晚餐，不覆盖原计划。
可追加｜偏好 少盐｜避开 虾,花生｜预算 150元｜报价 大米 1000克 12元｜到货 大米 周五｜到期 鸡蛋 2026-12-25
参数仅本次有效。日期可在指令后指定周一，如「智能排餐 2027-01-04」。采购清单用相同参数查询，重排可发「重新采购」。"""
COMMANDS=('智能排餐','下周排餐','下周采购','采购清单','重新排餐','重新采购','排餐帮助','下周需要买什么')


def source(start):
    with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as client:
        client.settimeout(8)
        client.connect('/run/familyhub-recipes/control')
        client.sendall((json.dumps(dict(weekly=str(start)))+'\n').encode())
        with client.makefile('rb') as stream:
            result=json.loads(stream.readline(4000000))
    if not isinstance(result,dict):
        raise ValueError('无法取得本周数据')
    return result


def num(v):
    return format(v,'.3f').rstrip('0').rstrip('.')


def options(text,today):
    cmd,*parts=[s.strip() for s in text.split('|')]
    words=cmd.split()
    if words[0] not in COMMANDS or len(words)>2:
        raise ValueError()
    start=date.fromisoformat(words[1]) if len(words)==2 else today+timedelta(days=7-today.weekday())
    if start.weekday() or start<today or (start-today).days>366:
        raise ValueError()
    cfg=dict(start=start,shopping='采购' in cmd or '买什么' in cmd,replace=cmd.startswith('重新'),
             prefer=[],avoid=[],budget=None,prices={},arrival={},expiry={})
    for part in parts:
        k,*args=part.split()
        if k in ('偏好','避开') and args:
            cfg['prefer' if k=='偏好' else 'avoid']+=re.split('[,、 ]+',' '.join(args))
        elif k=='预算' and len(args)==1 and re.fullmatch(r'\d{1,6}(?:\.\d\d?)?元?',args[0]):
            cfg['budget']=D(args[0].rstrip('元'))
        elif k=='报价' and len(args)==3:
            m=re.fullmatch(r'(\d{1,7}(?:\.\d{1,3})?)(克|枚|个|毫升)',args[1])
            if not m or D(m[1])<=0 or not re.fullmatch(r'\d{1,6}(?:\.\d\d?)?元?',args[2]):
                raise ValueError()
            cfg['prices'][args[0]]=(D(m[1]),m[2],D(args[2].rstrip('元')))
        elif k in ('到期','到货') and len(args)==2:
            when=start+timedelta(days=DAYS.index(args[1][1])) if re.fullmatch('周[一二三四五六日]',args[1]) else date.fromisoformat(args[1])
            cfg['arrival' if k=='到货' else 'expiry'][args[0]]=when
        else:
            raise ValueError()
    return cfg


def resolve(stock,label,aliases):
    if label in stock:
        return label
    hits=set(aliases)&stock.keys()
    return next(iter(hits)) if len(hits)==1 else label


def bill(needs,stock,cfg):
    """Minimal purchases covering each prefix and end target; no late arrivals backfill."""
    lines=[]
    cost=D(0)
    unknown=0
    urgent=0
    shortage=0
    for name in sorted(stock.keys()|needs.keys()):
        r=stock.get(name)
        uses=needs.get(name,[])
        if not uses and not r['floor'] and not r['reserved'] and not r['incoming']:
            continue
        units={u for _,_,u in uses}
        amount=sum((v for _,v,_ in uses),D(0))
        unit=r['unit'] if r else next(iter(units))
        prefix=name+' 需'+num(amount)+unit
        if len(units)>1 or units and unit not in units:
            lines.append(name+' 单位不符，待核实')
            unknown+=1
            continue
        if not r or r['qty'] is None or r['locked']:
            lines.append(prefix+(' · 未建库存' if not r else ' · 待盘点或核对'))
            unknown+=1
            continue
        expiry=cfg['expiry'].get(name,r.get('expiry'))
        arrival=cfg['arrival'].get(name)
        incoming=r['incoming']
        available=max(D(0),r['qty']-r['reserved'])
        extra=max(D(0),r['reserved']-r['qty'])
        balance=D(0)
        first=None
        bought=D(0)
        for day in range(7):
            when=cfg['start']+timedelta(days=day)
            if expiry and when>expiry:
                available=D(0)
            if arrival and max(arrival,cfg['start'])==when:
                balance+=incoming
            demand=sum(v for d,v,_ in uses if d==day)+(extra if not day else 0)
            used=min(available,demand)
            if used and expiry and expiry<=cfg['start']+timedelta(days=6):
                urgent+=1
            available-=used
            balance-=demand-used
            if day==6 and balance+available<r['floor']:
                balance-=max(r['floor'],r['target'])-available
            if balance<0:
                first=day if first is None else first
                bought-=balance
                balance=D(0)
        if expiry and expiry<cfg['start']+timedelta(days=6):
            prefix+=' · 现存到期'+str(expiry)
        if r['reserved']:
            prefix+=' · 另预留'+num(r['reserved'])+unit
        if incoming:
            prefix+=' · 在途'+num(incoming)+unit+('于'+str(arrival) if arrival else '到货待核，不抵缺口')
        if bought:
            shortage+=1
            prefix+=' · 周'+DAYS[first]+'起缺，周缺口'+num(bought)+unit
            price=cfg['prices'].get(name)
            if price and price[1]==unit:
                packs=(bought/price[0]).to_integral_value(rounding=ROUND_CEILING)
                cost+=packs*price[2]
                prefix+=f'，{packs}包 ¥{packs*price[2]:.2f}'
            else:
                prefix+='，待报价'
                unknown+=1
        else:
            prefix+=' · 够用'
        if uses or bought or incoming or r['reserved']:
            lines.append(prefix)
    return lines,cost,unknown,urgent,shortage


def values(dish):
    columns=zip(*(x[4] for x in dish['items']))
    return [None if None in col else sum(map(D,col)) for col in columns]


def expand(needs,day,dish,people,stock):
    out=defaultdict(list,{k:list(v) for k,v in needs.items()})
    for label,q,u,aliases,_ in dish['items']:
        name=resolve(stock,label,aliases)
        amount=D(q)*people/D(dish['servings'])
        if u in ('枚','个'):
            amount=amount.to_integral_value(rounding=ROUND_CEILING)
        out[name].append((day,amount,u))
    return out


def rank(needs,day,stock,cfg,recipes,recent):
    choices=[]
    for name,dish in recipes.items():
        terms=' '.join([name,dish['tags']]+[x[0] for x in dish['items']])
        terms+=' '+' '.join(a for item in dish['items'] for a in item[3])
        if any(t in terms for t in cfg['avoid']) or day<4 and (dish['pack'] is False or (dish['minutes'] or 0)>60):
            continue
        trial=expand(needs,day,dish,3 if day<4 else 1,stock)
        _,cost,unknown,urgent,missing=bill(trial,stock,cfg)
        kcal,protein,fibre=values(dish)
        prefer=sum(t in terms for t in cfg['prefer'])
        over=cfg['budget'] is not None and cost>cfg['budget']
        nutrition=(protein is None or fibre is None or kcal is None,-(protein or 0),-(fibre or 0))
        score=(over,unknown,-urgent,missing,name in recent[-1:],-prefer,recent.count(name),cost,nutrition,name)
        choices.append((score,name,trial))
    return min(choices,key=lambda x:x[0])[1:] if choices else (None,needs)


def suggest_cards(cfg,data,stock):
    """Keep source pairings and lunch suitability, never infer ingredient weights."""
    start=cfg['start']
    pool=data.get('cards',[])
    if not pool:
        return str(start)+' 起 · 暂无可选菜谱。请发「菜谱帮助」补录。'
    out=[str(start)+' 起 · Notion 搭配建议（用量待补）']
    chosen=set()
    for day in range(5):
        choices=[]
        for card in pool:
            text=card['terms']
            if card['name'] in chosen or (day<4 and not card['packed']) or any(t in text for t in cfg['avoid']):
                continue
            good=urgent=0
            for n,r in stock.items():
                expiry=cfg['expiry'].get(n,r.get('expiry'))
                if n in text and not r['locked'] and r['qty'] is not None and r['qty']>r['reserved']:
                    if not expiry or expiry>=start+timedelta(days=day):
                        good+=1
                        if expiry and expiry<=start+timedelta(days=6):
                            urgent+=1
            score=(-urgent,-sum(t in text for t in cfg['prefer']),-good,card['order'])
            choices.append((score,card['name']))
        name=min(choices)[1] if choices else None
        if name:
            chosen.add(name)
        out.append('周'+DAYS[day]+'晚 '+(name or '待定')+('（留次日便当）' if name and day<4 else ''))
    out.append('周末待定。按原组合、关键词和现存线索筛选，不代表库存足够。请核对忌口与复热条件。')
    out.append('无完整配方，无法核算本方案营养、缺口及预算。发「菜谱帮助」补录后重算。')
    if cfg['shopping']:
        out.append('原采购单只适用于原菜单，未套用到新方案。')
    return '\n'.join(out)


def render(cfg,data,stock,snapshot=None):
    start=cfg['start']
    recipes=data['recipes']
    grid=None if cfg['replace'] else data['grid']
    fixed=bool(grid)
    if not fixed and not recipes:
        return suggest_cards(cfg,data,stock)
    saved=snapshot if fixed and snapshot and snapshot['grid']==grid else None
    menu={row[0]:row[1:] for row in grid[1:]} if fixed else {}
    needs=defaultdict(list)

    recent=[]
    gaps=[]
    warnings=[]
    days=[]
    for day in range(7):
        def slot(key):
            return menu.get(key,['待定']*7)[day]
        breakfast,lunch,dinner=map(slot,('早餐','午餐','晚餐'))
        if not fixed and day<5:
            name,needs=rank(needs,day,stock,cfg,recipes,recent)
            if name:
                dinner=name
                recent.append(name)
            else:
                gaps.append('缺少可选家庭菜谱')
        if 1<=day<=4 and days[-1][0]!='待定' and (not fixed or days[-1][0]==lunch):
            lunch='前晚便当'
        note=''
        if fixed:
            if day<5 and dinner not in ('待定','外食'):
                for dish in re.split('[＋+]',dinner):
                    if dish not in recipes:
                        gaps.append(dish)
                    else:
                        needs=expand(needs,day,recipes[dish],3 if day<4 else 1,stock)
                note=' · '+('3份' if day<4 else '1份')
            if slot('千卡')!='待定':
                note+=' · 原表千卡 '+slot('千卡')
            if any(x in breakfast+lunch+dinner for x in cfg['avoid']):
                warnings.append('周'+DAYS[day]+'原计划含避开词，请换菜')
        elif dinner!='待定':
            kcal,protein,fibre=values(recipes[dinner])
            note=' · '+('3份' if day<4 else '1份')+'，每标准份'+(
                ' / '.join('未知' if v is None else str(round(v,1))+u
                           for v,u in zip((kcal,protein,fibre),('千卡','g蛋白','g纤维'))))
        days.append((dinner,'周'+DAYS[day]+' 早'+breakfast+'｜午'+lunch+'｜晚'+dinner+note))
    if saved:
        covered={name for name in needs}
        for day,n,q,u in saved['needs']:
            if n in covered:
                warnings.append(n+'与原周需求重叠，未另加原表量，请人工核对。')
            else:
                needs[n].append((day,D(str(q)),u))
    lines,cost,unknown,_,_=bill(needs,stock,cfg)
    out=[str(start)+' 起 · '+('Notion 已排周' if fixed else '家庭推荐周')+' · 只读草稿']
    if cfg['shopping']:
        if saved:
            out+=saved['purchase']
        out+=['按已知用量核算（不叠加原购物车）']+lines
        if not lines:
            out.append('暂无可核算需求。')
        if cost or not unknown and not gaps:
            out.append('缺口已报价小计 ¥%.2f（不含人工、配送）'%cost)
        if unknown or gaps:
            out.append('资料不全，不能据此判定全周预算。')
        if any(r['incoming'] for r in stock.values()):
            out.append('下单前核对在途日期，勿重复购买。')
    else:
        out.extend(line for _,line in days)
        out.append('便当按前晚同锅核算，不再加一锅。三份可按晚餐、便当、另一人晚餐 2∶2∶3 分配。')
        if fixed:
            out.append('沿用原菜单，营养为原表估算，非实际摄入。另拟请发「重新排餐」。')
        else:
            out.append('仅推荐工作日晚餐与便当，早餐及其他餐待定。按菜谱标签与食材关键词筛选，请自行核对过敏原、时长及复热条件。')
        if saved:
            out.append(saved['summary'])
        out.append('发「'+('下周采购' if fixed else '重新采购')+' '+str(start)+'」查看缺料，附上相同参数。')
    if cfg['budget'] is not None:
        reference=D(saved['reference']) if saved and 'reference' in saved else None
        out.append('采购预算 ¥%.2f · '%cfg['budget']+('原清单参考价超预算' if reference and reference>cfg['budget'] else
                   '已知缺口超预算' if cost>cfg['budget'] else
                   '已知部分未超，未核全周总价' if gaps or unknown or fixed else '已知食材缺口未超'))
    if gaps:
        out.append('待补用量或核对：'+'、'.join(dict.fromkeys(gaps))+'。可发「菜谱帮助」。')
    if fixed and cfg['prefer']:
        warnings.append('保留原菜单。需要按偏好另拟请用「重新排餐」。')
    out.extend(dict.fromkeys(warnings))
    return '\n'.join(out)


def weekly(inv,text,today,folder=Path('/var/lib/wechat-inventory/plans')):
    if text=='排餐帮助':
        return HELP
    try:
        cfg=options(text,today)
    except (ValueError,IndexError):
        return '请检查日期和参数。\n'+HELP
    start=cfg['start']
    data,stock,saved=inputs(inv,start,folder)
    for key in ('expiry','arrival'):
        for name in cfg[key]:
            if name not in stock:
                return '未找到库存全名：'+name
    return render(cfg,data,stock,saved)


def inputs(inv,start,folder=Path('/var/lib/wechat-inventory/plans')):
    data=source(start)
    stock={}
    for r in inv.api.rows():
        name=r['name']
        if name in stock:
            raise ValueError('库存有重名食材')
        v=inv.item(r['id'])
        expiry,target=data['metadata'].get(name,(None,None))
        stock[name]=dict(unit=r['unit'],qty=None if r['qty'] is None else D(r['qty'])/1000,
                         floor=D(r['floor'] or 0)/1000,target=D(target or 0),
                         reserved=D(v['reserved'])/1000,incoming=D(v['incoming'])/1000,
                         locked=v['locked'],expiry=date.fromisoformat(expiry) if expiry else None)
    path=folder/(str(start)+'.json')
    saved=json.loads(path.read_text()) if path.is_file() else None
    return data,stock,saved
