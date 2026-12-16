"""Deterministic shared cookbook. No stock or meal writes."""
import hashlib
import json
import os
import re
import secrets
import socketserver
from decimal import Decimal as D
from pathlib import Path
from unicodedata import normalize

import psycopg
from psycopg.types.json import Jsonb

HELP = """家庭菜谱 · 私聊指令
添加菜谱 番茄炒蛋，两人份，两个番茄三个鸡蛋\n发「菜谱导入帮助」了解截图、网址、AI 生成和做饭反馈。\n菜谱列表 / 搜索菜谱 番茄\n做饭 菜名 2人（预览用量，确认后扣库存）
菜谱 番茄炒蛋 3人
创建菜谱 番茄炒蛋｜2人｜番茄300克，鸡蛋100克｜切块；炒蛋；合炒
修改菜谱 番茄炒蛋｜步骤 切块；炒熟
修改菜谱 番茄炒蛋｜食材 番茄250克，鸡蛋2枚=100克
按提示确认后全家可见。克为整锅可食重，枚数等可另附实称净重。
可追加｜偏好 少盐｜图片 https://开头的公开图片地址
菜谱评分 番茄炒蛋 5 喜欢（仅自己可见）
菜谱 番茄炒蛋 v1 / 菜谱来源 番茄炒蛋 / 查食材 香菇"""

UNITS = {'g':'克','ml':'毫升','egg':'枚','piece':'个'}
NUTS = ['热量','蛋白质','脂肪','可利用碳水','纤维','钠']
SUFFIX = ['千卡','g','g','g','g','mg']


class Invalid(Exception):
    pass


def need(flag, message):
    if not flag:
        raise Invalid(message)


def fmt(v):
    s = format(v, '.3f').rstrip('0').rstrip('.')
    return '<0.001' if s=='0' and v>0 else s


def digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def component(c, text):
    m = re.fullmatch(r'([^\d=]+?)\s*(\d{1,6}(?:\.\d{1,3})?)\s*(千克|公斤|克|kg|g|ml|毫升|升|l|枚|个)(?:\s*=\s*(\d{1,6}(?:\.\d{1,3})?)\s*(?:克|g))?', text.strip(), re.I)
    need(m, '用量格式示例：番茄300克，鸡蛋2枚=100克。请分别填写整锅用量。')
    label, qty, unit, weighed = m.groups()
    label = label.strip()
    need(0 < len(label) <= 32 and D(qty)>0, '食材名称或用量无效。')
    amount, unit = c.execute('SELECT * FROM hub.food_unit(%s,%s)',(D(qty),unit)).fetchone()
    grams = D(weighed) if weighed else amount if unit=='g' else None
    need(grams is None or grams>0 and (unit!='g' or grams<=amount), '可食净重需大于零，且不能超过毛重。')
    match = c.execute('SELECT release,food_key FROM hub.food_name WHERE name=%s',(label,)).fetchone()
    return [label,str(amount),unit,str(grams) if grams else None,*(match or (None,None))]


def find(c, name, version=None):
    rows = c.execute("""SELECT r.id,r.family_owned,v.id,v.version,v.servings,v.steps,v.tags,v.image_ref,v.provenance
        FROM hub.recipe r JOIN hub.recipe_version v ON r.id=v.recipe_id
        WHERE NOT r.retired AND r.name=%s AND (r.family_owned OR EXISTS
          (SELECT FROM hub.notion_active a WHERE a.local_id=r.id AND a.entity='recipe'))
        ORDER BY r.family_owned DESC,v.version DESC""",(name,)).fetchall()
    if not rows:
        return None
    rows = [r for r in rows if r[1]==rows[0][1]]
    need(len({r[0] for r in rows})==1,'存在同名来源，请先核对菜单。')
    row = next((r for r in rows if version is None or version==r[3]), None)
    need(row, '该版本不存在。')
    rid, owned, vid, num, portions, steps, tags, photo, provenance = row
    items = c.execute("""SELECT label,quantity::text,unit,edible_g::text,release,food_key
        FROM hub.recipe_component WHERE version_id=%s ORDER BY position""",(vid,)).fetchall()
    return dict(name=name,owned=owned,id=str(rid),vid=str(vid),version=num,
                portions=int(portions) if portions and portions==int(portions) else str(portions) if portions else None,
                steps=steps,tags=tags,photo=photo,items=items,provenance=provenance)


def parse(c, text, create):
    fields = [s.strip() for s in re.split(r'[|\n]+',text)]
    name = fields.pop(0)
    need(re.fullmatch(r'[\w·-]{1,32}',name),'菜名限32字，不含空格。例：创建菜谱 番茄炒蛋｜2人｜番茄300克，鸡蛋100克｜切块；合炒')
    old = find(c,name)
    need(not create or not old,'已有同名菜谱，请发「修改菜谱 '+name+'｜步骤 新做法」。')
    need(create or old,'找不到这道菜，请先查「菜谱列表」。')
    b = dict(name=name,base=digest(old),portions=None,steps=[],items=[],tags=None,photo=None)
    if old:
        for k in ('portions','steps','items','tags','photo','provenance'):
            b[k]=old[k]
    seen=set()
    for i,s in enumerate(fields):
        parts=re.fullmatch(r'(?:份数[: ]*)?([1-9]\d?)(?:人份|人|份)',s)
        f=re.fullmatch(r'(步骤|食材|偏好|图片)[: ]*(.+)',s)
        if parts:
            k='份数'
            b['portions']=int(parts[1])
        else:
            if f and (len(fields)<3 or i!=1 or not re.search(r'\d',s) or s.startswith('食材')):
                k,value=f.groups()
            else:
                need(len(fields)>=3 and i in (1,2),'修改请注明字段，如「修改菜谱 番茄炒蛋｜食材 番茄200克，鸡蛋100克」。')
                k,value=('食材' if i==1 else '步骤'),s
            if k=='食材':
                items=[component(c,t) for t in re.split('[,、;]',value)]
                need(len(items)<=20,'每道菜最多20项。')
                b['items']=items
                b['provenance']=['用户填写']*len(items)
            elif k=='步骤':
                b['steps']=[v.strip() for v in value.split(';') if v.strip()]
                need(0<len(b['steps'])<=15 and len(value)<=500,'请写1至15步，总长不超过500字。')
            elif k=='偏好':
                need(len(value)<=60,'偏好限60字。')
                b['tags']=None if value=='清除' else value
            else:
                need(value=='清除' or re.fullmatch(r'https://[a-zA-Z0-9.-]+/[\w./%-]{1,180}',value),
                     '只关联无参数的 HTTPS 图片链接，不要发送带密钥的链接。')
                b['photo']=None if value=='清除' else value
        need(k not in seen,'同一字段只填一次。')
        seen.add(k)
    need(len(json.dumps(b,ensure_ascii=False))<=5200,'菜谱内容过长，请精简。')
    need(seen and b['steps'] and b['items'] and b['portions'],
         '请补齐份数、食材和步骤。例：修改菜谱 '+name+'｜2人｜食材 番茄300克，鸡蛋100克｜步骤 切块；合炒')
    return b


def show(c,b,target=None):
    base=D(b['portions']) if b['portions'] else None
    need(not target or base,'原菜谱缺份数，请先补录，不能按人数换算。')
    count=D(target) if target else base
    scale=count/base if base else D(1)
    lines=[b['name']+(' · '+('家庭' if b['owned'] else 'Notion')+' v'+str(b['version']) if 'version' in b else ''),
           ('按'+fmt(count)+'人 · 原方'+fmt(base)+'份' if base else '份数待补录')]
    totals=[D(0)]*6
    missing=[]
    sources=set()
    origins=b.get('provenance') or ['旧版未标注']*len(b['items'])
    for origin,(label,q,u,g,release,key) in zip(origins,b['items']):
        amount=fmt(D(q)*scale)+UNITS[u]
        if g and (u!='g' or D(g)!=D(q)):
            amount+='（可食'+fmt(D(g)*scale)+'克）'
        rec=c.execute("""SELECT standard_name,energy_kj,protein_g,fat_g,available_carbs_g,fibre_g,sodium_mg
                         FROM hub.food_catalog WHERE release=%s AND food_key=%s""",(release,key)).fetchone() if key else None
        if rec:
            sources.add('中国食物成分表' if key.startswith('CN') else 'AFCD 3')
        lines.append(label+amount+(' → '+rec[0] if rec and rec[0]!=label else '')+
                     ('（未匹配）' if not rec else '（缺净重）' if not g else '')+' · '+origin)
        if not rec or not g:
            missing.append(label)
            continue
        for i,value in enumerate(rec[1:]):
            if totals[i] is not None:
                totals[i]=None if value is None else totals[i]+value*D(g)/100/(D('4.184') if i==0 else 1)
    if b['tags']:
        lines.append('共享偏好：'+b['tags'])
    if b['photo']:
        lines.append('图片：'+(b['photo'] if b['photo'].startswith('https://') and '?' not in b['photo'] else '见 Notion 原稿'))
    lines.extend(str(i)+'. '+step for i,step in enumerate(b['steps'],1))
    if not b['items'] or not base:
        lines.append('食材用量或份数待补录，暂无营养合计。')
    elif missing:
        lines.append('营养未合计，请核对：'+'、'.join(missing)+'。可发「查食材 名称」。')
    else:
        for title,factor in [('整锅',scale),('每份',1/base)]:
            lines.append(title+'估算：'+'，'.join(n+('未知' if v is None else ('<0.1' if 0<v*factor<D('0.05') else str(round(v*factor,1)))+s)
                       for n,v,s in zip(NUTS,totals,SUFFIX)))
    if sources:
        lines.append('来源：'+' / '.join(sorted(sources))+' · 按所列可食重量，未知项不补零。')
    risks=[s for s in ['虾','奶','蛋','豆','核桃','花生','腰果','坚果','芝麻','小麦','鱼'] if any(s in x[0] for x in b['items'])]
    if risks:
        lines.append('留意过敏原（非完整清单）：'+'、'.join(risks))
    return '\n'.join(lines)


def save(c,actor,code,cancel):
    draft=c.execute("""SELECT body,saved FROM hub.recipe_draft
                       WHERE member_id=%s AND code=%s AND expires>now() FOR UPDATE""",(actor,code)).fetchone()
    need(draft,'未找到你的有效草稿，请重新发送。')
    b,saved=draft
    if saved:
        return '已保存「'+b['name']+'」，未重复写入。'
    if cancel:
        c.execute('DELETE FROM hub.recipe_draft WHERE member_id=%s AND code=%s',(actor,code))
        return '已取消菜谱草稿。'
    c.execute("SELECT pg_advisory_xact_lock(hashtext(%s))",(b['name'],))
    old=find(c,b['name'])
    need(digest(old)==b['base'],'菜谱已变更，请重新查询后再修改。')
    if old and old['owned']:
        rid,num=old['id'],old['version']+1
    else:
        rid=c.execute('INSERT INTO hub.recipe(name,family_owned) VALUES (%s,true) RETURNING id',(b['name'],)).fetchone()[0]
        num=1
    vid=c.execute("""INSERT INTO hub.recipe_version(recipe_id,version,servings,steps,tags,image_ref,author,provenance)
                     VALUES(%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                  (rid,num,b['portions'],Jsonb(b['steps']),b['tags'],b['photo'],actor,Jsonb(b.get('provenance')))).fetchone()[0]
    for i,item in enumerate(b['items']):
        c.execute("INSERT INTO hub.recipe_component VALUES(%s,%s,%s,%s,%s,%s,%s,%s)",(vid,i,*item))
    c.execute("UPDATE hub.recipe_draft SET saved=%s WHERE member_id=%s AND code=%s",(vid,actor,code))
    return '已保存共享菜谱「'+b['name']+'」v'+str(num)+'，未改库存。'


def handle(c,agent,mid,text,origins=None):
    need(re.fullmatch(r'main|family-[a-z0-9]{2,24}',agent) and mid and len(text)<=1800,'请求无效。')
    q=normalize('NFKC',text).strip()
    if origins is not None:
        need(q.startswith('创建菜谱 ') and isinstance(origins,list) and
             all(v in ('用户填写','原文用量','截图识别','网页原文','做饭反馈','AI建议') for v in origins),
             '导入来源无效。')
    if q=='菜谱帮助':
        return HELP
    row=c.execute('SELECT id FROM hub.member WHERE agent=%s AND active',(agent,)).fetchone()
    if not row:
        c.execute('INSERT INTO hub.member(agent) VALUES(%s) ON CONFLICT DO NOTHING',(agent,))
        row=c.execute('SELECT id FROM hub.member WHERE agent=%s AND active',(agent,)).fetchone()
    need(row,'该成员未启用。')
    actor=row[0]
    c.execute("SELECT set_config('hub.member_id',%s,true)",(str(actor),))
    c.execute("DELETE FROM hub.recipe_draft WHERE expires<=now()")
    if q=='查看菜谱草稿':
        rows=c.execute('''SELECT body,code FROM hub.recipe_draft
            WHERE member_id=%s AND saved IS NULL AND expires>now()
            ORDER BY expires DESC LIMIT 4''',(actor,)).fetchall()
        return '\n\n'.join(show(c,b)+'\n确认菜谱 '+code+' 或 取消菜谱 '+code
                             for b,code in rows) or '你暂无待确认的菜谱，草稿10分钟后过期。'
    m=re.fullmatch(r'(确认|取消)菜谱\s*(\d{8})',q)
    if m:
        return save(c,actor,m[2],m[1]=='取消')
    m=re.fullmatch(r'(创建|新建|新增|修改|更新)菜谱\s*(.+)',q,re.S)
    if m:
        mid=hashlib.sha256(mid.encode()).hexdigest()
        c.execute('SELECT pg_advisory_xact_lock(hashtext(%s))',(mid,))
        prev=c.execute('SELECT body,code,saved FROM hub.recipe_draft WHERE member_id=%s AND mid=%s',(actor,mid)).fetchone()
        if prev:
            b,code,saved=prev
            if saved:
                return '该菜谱已保存。'
        else:
            b=parse(c,m[2],m[1] not in ('修改','更新'))
            if origins is not None:
                need(len(origins)==len(b['items']),'食材与来源不匹配。')
                b['provenance']=origins
            code=str(secrets.randbelow(90000000)+10000000)
            c.execute("INSERT INTO hub.recipe_draft(member_id,mid,code,body) VALUES(%s,%s,%s,%s)",(actor,mid,code,Jsonb(b)))
        return '私人草稿 · 确认后全家可见（不改 Notion）\n'+show(c,b)+'\n10分钟内发送「确认菜谱 '+code+'」或「取消菜谱 '+code+'」。'

    m=re.fullmatch(r'(?:食材查询|查食材)\s*(.{1,32})',q)
    if m:
        rows=c.execute("""SELECT standard_name FROM hub.food_lookup
                          WHERE strpos(name,%s)>0 GROUP BY standard_name ORDER BY standard_name LIMIT 15""",
                       (m[1],)).fetchall()
        return '标准食材：'+('、'.join(r[0] for r in rows) or '无匹配，请换个关键词。')
    m=re.fullmatch(r'(?:家庭)?菜谱(?:列表)?(?:\s+第?([1-9]\d?)页)?|搜索菜谱\s*(.{1,32})',q)
    if m:
        page=int(m[1] or 1)
        rows=c.execute("""SELECT DISTINCT r.name FROM hub.recipe r
            WHERE NOT r.retired AND (r.family_owned OR EXISTS
              (SELECT FROM hub.notion_active a WHERE a.entity='recipe' AND a.local_id=r.id))
              AND strpos(r.name,%s)>0 ORDER BY r.name LIMIT 21 OFFSET %s""",
              (m[2] or '',(page-1)*20)).fetchall()
        return '家庭菜谱 · '+str(page)+'页\n'+('、'.join(r[0] for r in rows[:20]) or '未找到')+(
            '\n更多请发「菜谱列表 '+str(page+1)+'页」。' if len(rows)>20 else '')+'\n发「菜谱 菜名」查看或「菜谱帮助」。'
    m=re.fullmatch(r'菜谱来源\s*(\S+)(?:\s+[vV](\d{1,6}))?',q)
    if m:
        b=find(c,m[1],int(m[2]) if m[2] else None)
        need(b,'未找到这道菜。')
        lines=['食材来源 · '+b['name']+' v'+str(b['version'])]
        for label,_,_,_,release,key in b['items']:
            if not key:
                lines.append(label+' 未匹配')
            else:
                row=c.execute('SELECT standard_name,derivation FROM hub.food_catalog WHERE release=%s AND food_key=%s',(release,key)).fetchone()
                lines.append(label+' → '+row[0]+' · '+release+' '+key+' · '+row[1])
        return '\n'.join(lines) if b['items'] else 'Notion 原稿暂无结构化食材。'
    m=re.fullmatch(r'菜谱评分\s*(\S+)\s+([1-5])(?:分)?(?:\s+(.{1,80}))?',q)
    if m:
        b=find(c,m[1])
        need(b,'未找到这道菜。')
        c.execute("""INSERT INTO hub.recipe_rating(member_id,version_id,score,note)
                     VALUES(%s,%s,%s,%s) ON CONFLICT(member_id,version_id)
                     DO UPDATE SET score=excluded.score,note=excluded.note""",(actor,b['vid'],m[2],m[3]))
        return '已保存你对该版本的私人评分。'
    m=re.fullmatch(r'(?:查询|查看|家庭)?菜谱\s*(\S+)(?:\s+[vV](\d{1,6}))?(?:\s+([1-9]\d?)(?:人份|人|份))?',q)
    if m:
        b=find(c,m[1],int(m[2]) if m[2] else None)
        need(b,'未找到菜谱，请发「菜谱列表」或「菜谱帮助」。')
        rating=c.execute('SELECT score,note FROM hub.recipe_rating WHERE version_id=%s',(b['vid'],)).fetchone()
        return show(c,b,m[3])+('\n我的评分：'+str(rating[0])+'分 '+(rating[1] or '') if rating else '')
    return HELP


def cooking_plan(c,name):
    """Read only. Return weighed purchase quantities, never private notes or ratings."""
    need(isinstance(name,str) and 0<len(name)<=64,'请填写菜名。')
    b=find(c,name)
    need(b,'未找到这道菜，请查「菜谱列表」。')
    need(b['items'] and b['portions'],
         '该菜谱还没有完整用量，请先发「修改菜谱 '+name+'｜2人｜食材 …」补齐整锅份数和用量。')
    items=[]
    for label,q,u,_,release,key in b['items']:
        names=[]
        if key:
            names=[r[0] for r in c.execute(
                'SELECT name FROM hub.food_name WHERE release=%s AND food_key=%s ORDER BY name',
                (release,key))]
        items.append(dict(label=label,quantity=q,unit=UNITS[u],names=names))
    return dict(version=b['version'],vid=b['vid'],portions=str(b['portions']),items=items)


def weekly_source(c,start):
    """Public household inputs only. No chat history, member notes or meal records."""
    need(isinstance(start,str) and re.fullmatch(r'\d{4}-\d\d-\d\d',start),'周一日期无效。')
    source=c.execute("""SELECT evidence->'grid' FROM hub.notion_active
                       WHERE entity='week' AND evidence->>'start'=%s""",(start,)).fetchone()
    dates=c.execute("""SELECT i.name,l.expires_on,i.restock_target FROM hub.ingredient i
        JOIN hub.stock_lot l ON l.ingredient_id=i.id AND l.lot_key='notion-total'
        JOIN hub.notion_active a ON a.entity='ingredient' AND a.local_id=i.id""")
    metadata={n:[str(d) if d else None,str(t) if t is not None else None] for n,d,t in dates}
    recipes={}
    for name,version,servings,tags,minutes,pack,label,q,u,g,names,kj,protein,fibre in c.execute("""
        WITH latest AS (
            SELECT DISTINCT ON (r.id) r.name,v.* FROM hub.recipe r JOIN hub.recipe_version v ON v.recipe_id=r.id
            WHERE r.family_owned AND NOT r.retired ORDER BY r.id,v.version DESC)
        SELECT v.name,v.version,v.servings,v.tags,v.minutes,v.suitable_for_lunchbox,
               x.label,x.quantity,x.unit,x.edible_g,
               ARRAY(SELECT n.name FROM hub.food_name n WHERE n.release=x.release AND n.food_key=x.food_key),
               f.energy_kj,f.protein_g,f.fibre_g
        FROM latest v JOIN hub.recipe_component x ON x.version_id=v.id
        LEFT JOIN hub.food_catalog f USING(release,food_key)
        WHERE v.servings>0 ORDER BY v.name,x.position"""):
        dish=recipes.setdefault(name,dict(version=version,servings=str(servings),tags=tags or '',
                              minutes=minutes,pack=pack,items=[]))
        macros=[str(g*value/100/div/servings) if g is not None and value is not None else None
                for value,div in [(kj,D('4.184')),(protein,1),(fibre,1)]]
        dish['items'].append([label,str(q),UNITS[u],names,macros])
    latest=c.execute("""SELECT evidence->'recipes',evidence->'grid',evidence->'notes'
                        FROM hub.notion_active WHERE entity='week'
                        ORDER BY source_edited_at DESC LIMIT 1""").fetchone()
    cards=[]
    if latest:
        dishes,grid,notes=latest
        slots={r[0]:r[1:] for r in grid[1:]}
        for idx,pair in dishes.items():
            day=int(idx)
            if not pair or day not in range(7):
                continue
            packed=(day<4 and any('周二到周五午餐带前晚便当' in note for note in notes)
                    and slots['午餐'][day+1]==slots['晚餐'][day])
            name='＋'.join(d['name'] for d in pair)
            terms=' '.join(' '.join([d['name'],d.get('note') or '',*d['steps']]) for d in pair)
            cards.append(dict(name=name,terms=terms,packed=packed,order=day))
    return dict(cards=cards,grid=source[0] if source else None,metadata=metadata,recipes=recipes,
                template=latest[1] if latest else None)


def reply(data,db='familyhub'):
    try:
        with psycopg.connect(dbname=db,host='/var/run/postgresql',user='hub_app',
                             connect_timeout=3,options='-c statement_timeout=3000') as c:
            if 'weekly' in data:
                return weekly_source(c,data['weekly'])
            if 'cooking' in data:
                return cooking_plan(c,data['cooking'])
            return handle(c,data['actor'],data['mid'],data['text'],data.get('origins'))
    except Invalid as e:
        return str(e)


class Request(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(4)
        try:
            answer=reply(json.loads(self.rfile.readline(16000)))
        except Exception as exc:
            print('Recipe request failed:',type(exc).__name__,flush=True)
            answer='菜谱服务异常，请先查询保存结果。'
        self.wfile.write(json.dumps(answer,ensure_ascii=False).encode())


if __name__=='__main__':
    path='/run/familyhub-recipes/control'
    Path(path).unlink(missing_ok=True)
    with socketserver.UnixStreamServer(path,Request) as service:
        os.chmod(path,0o660)
        service.serve_forever()
