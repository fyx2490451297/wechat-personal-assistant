"""Only edit one plain-text meal cell on the configured weekly Notion page."""
import datetime as dt
import json
from pathlib import Path
import re
import runpy
import secrets
import time

PAGE=Path('/var/lib/menusync/page')
SYNC=Path('/usr/local/lib/wechat-menu/sync.py')


class MenuError(Exception):
    pass


def require(ok,msg='菜单格式或授权页面已改变，未写入。'):
    if not ok:
        raise MenuError(msg)


def snapshot(api,date,slot):
    page=PAGE.read_text().strip()
    require(re.fullmatch('[0-9a-f]{32}',page))
    metadata=api.request('pages/'+page)
    require(not metadata.get('archived') and not metadata.get('in_trash'))
    sync=runpy.run_path(str(SYNC))
    title=next(sync['text'](v['title']) for v in metadata['properties'].values() if v['type']=='title')
    blocks=api.request('blocks/'+page+'/children?page_size=100')['results']
    table=next(b for b in blocks if b['type']=='table')
    require(re.fullmatch('[0-9a-f-]{36}',table['id']))
    children=api.request('blocks/'+table['id']+'/children?page_size=100')
    require(not children['has_more'])
    rows=children['results']
    plain=[[sync['text'](c) for c in r['table_row']['cells']] for r in rows]
    week=sync['parse'](title,plain,[])
    require(week['start']<=date<=week['end'],'日期不在当前授权菜单周内。')
    column=1+dt.date.fromisoformat(date).weekday()
    row=next(r for r,c in zip(rows,plain) if c[0]==slot)
    require(re.fullmatch('[0-9a-f-]{36}',row['id']))
    cells=row['table_row']['cells']
    # The API replaces a whole row. Refuse unsupported content rather than
    # stripping mentions, equations or links from adjacent cells.
    out=[]
    for cell in cells:
        parts=[]
        for item in cell:
            require(item['type']=='text' and not item['text'].get('link'),'该行含链接或特殊内容，请直接在 Notion 编辑。')
            parts.append({k:item[k] for k in ('type','text','annotations') if k in item})
        out.append(parts)
    require(len(out[column])<=1,'该格有多段格式，请直接在 Notion 编辑。')
    return dict(page=page,row=row['id'],column=column,cells=out,version=row['last_edited_time'])


def value(s):
    return ''.join(t['text']['content'] for t in s['cells'][s['column']])


def handle(db,api,actor,mid,text,today):
    db.execute("""CREATE TABLE IF NOT EXISTS menu_edits(
      code TEXT PRIMARY KEY, actor TEXT, mid TEXT, created INTEGER, state TEXT,
      date TEXT, slot TEXT, dish TEXT, original TEXT, result TEXT, UNIQUE(actor,mid))""")
    now=int(time.time())
    with db:
        db.execute("UPDATE menu_edits SET state='过期',original=NULL WHERE state='草稿' AND created<=?",(now-600,))
    old=db.execute('SELECT * FROM menu_edits WHERE actor=? AND mid=?',(actor,mid)).fetchone()
    if old:
        return '重复消息，菜单 '+old['code']+' '+old['state']
    m=re.fullmatch(r'(确认|取消|撤销)菜单\s*([0-9a-f]{8})',text)
    if m:
        action,code=m.groups()
        e=db.execute('SELECT * FROM menu_edits WHERE actor=? AND code=?',(actor,code)).fetchone()
        require(e,'没有你本人的菜单编号。')
        if action=='撤销':
            require(e['state']=='完成','只能撤销本人已完成的菜单变更。')
            date,slot,dish=e['date'],e['slot'],value(json.loads(e['original']))
            current=snapshot(api,date,slot)
            require(current==json.loads(e['result']),'菜单已有后续修改，不能撤销。')
        else:
            if e['state']!='草稿':
                return '菜单 '+code+' '+e['state']+'，未重复执行。'
            if action=='取消':
                with db:
                    db.execute("UPDATE menu_edits SET state='取消',original=NULL WHERE code=?",(code,))
                return '已取消，菜单未修改。'
            current=snapshot(api,e['date'],e['slot'])
            require(current==json.loads(e['original']),'菜单已变动，请重新预览。')
            require(0<=time.time()-e['created']<600,'已过期，请重新预览。')
            cells=current['cells']
            i=current['column']
            cell=cells[i] or [{'type':'text'}]
            cell[0]['text']={'content':e['dish']}
            cells[i]=cell if e['dish'] else []
            with db:
                db.execute("UPDATE menu_edits SET state='待核对' WHERE code=?",(code,))
            try:
                api.request('blocks/'+current['row'],'PATCH',{'table_row':{'cells':cells}})
                result=snapshot(api,e['date'],e['slot'])
                require(result['row']==current['row'] and value(result)==e['dish'])
            except Exception:
                return '菜单 '+code+' 待核对，请查看 Notion 原表，勿重复操作。'
            with db:
                db.execute("UPDATE menu_edits SET state='完成', result=? WHERE code=?",(json.dumps(result),code))
            return '菜单已更新 '+code+'，微信菜单缓存约五分钟内刷新。可发「撤销菜单 '+code+'」预览还原。'
    else:
        request=re.fullmatch(r'改菜单:(\d{4}-\d\d-\d\d):(早餐|午餐|晚餐):([^:\n\r]{1,70})',text)
        require(request,'请指定日期、餐次和一道菜单内容。')
        date,slot,dish=request.groups()
        require(date>=today and dish.strip(),'请填写今天或之后的菜单。')
        current=snapshot(api,date,slot)
    require(len(dish)<=70 and not re.search(r'[\x00-\x1f]|(?:确认|撤销|取消)(?:菜单|库存)|https?://',dish),'请仅填写简短菜名。')
    before=value(current)
    require(len(before)<=70 and not re.search(r'[\x00-\x1f]|(?:确认|撤销|取消)(?:菜单|库存)|https?://',before),'原菜名不适合自动修改。')
    require(before!=dish,'菜单内容相同，无需修改。')
    code=secrets.token_hex(4)
    with db:
        db.execute('INSERT INTO menu_edits VALUES(?,?,?,?,?,?,?,?,?,NULL)',
                   (code,actor,mid,now,'草稿',date,slot,dish,json.dumps(current)))
    return (date+slot+' · '+(before or '待定')+' → '+(dish or '待定')+
            '\n仅修改这一个餐次，不扣库存。10分钟内发「确认菜单 '+code+'」或「取消菜单 '+code+'」。')
