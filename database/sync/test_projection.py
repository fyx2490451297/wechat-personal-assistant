"""Run against an empty disposable cluster database after migrations."""
import copy
import os
import re
import sys
from pathlib import Path
import uuid
import psycopg

sys.path.insert(0,str(Path(__file__).resolve().parent))
from project import Sync
from export import validate_grid

db=os.environ['HUB_DB']
assert re.fullmatch('familyhub_test_[a-f0-9]{12}',db)
stamp='2026-01-01T00:01:00Z'
grid=[['餐次']+['周'+s+' · '+str(i+5) for i,s in enumerate('一二三四五六日')],
      ['早餐']+['待定']*7,['午餐']+['待定','示例']+['待定']*5,['晚餐','示例']+['待定']*6]
title='测试 2026-01-05 至 2026-01-11'
start=validate_grid(title,grid)
def item(name,qty):
    return dict(id=str(uuid.uuid4()),name=name,edited=stamp,qty=qty,unit='克',floor=None,
                counted=None,staple=False,note='')
items=[item('A',None),item('B',0)]
week=dict(id=str(uuid.uuid4()),grid=grid,title=title,start=start,edited=stamp,
          notes=['周二到周五午餐带前晚便当'],recipes={'0':[dict(name='示例',servings=None,
                                                 steps=['步骤'],note='',image=None)]})
data={'week':week,'inventory':dict(source=str(uuid.uuid4()),items=items)}
with psycopg.connect(dbname=db,user='hub_app',host='/var/run/postgresql') as c:
    def run(payload):
        with c.transaction():
            return Sync(c).run(payload)
    first=run(data)
    assert first['unknown']==first['zero']==1 and first['links']==2
    assert run(data)['changed']==0
    items[1]['qty']=12.345
    assert run(data)['changed']==1
    items.pop(0)
    assert run(data)['removed']==2
    assert run(data)['removed']==0
    items.insert(0,item('C',4))
    assert run(data)['changed']==2
    bad=copy.deepcopy(data)
    bad['inventory']['items'][0]['qty']=5
    bad['week']['grid'][1].pop()
    try:
        run(bad)
    except ValueError:
        pass
    else:
        raise AssertionError('Invalid batch accepted')
    assert run(data)['changed']==0
    assert c.execute("SELECT count(*) FROM hub.notion_active WHERE entity='ingredient'").fetchone()[0]==2
    assert c.execute("SELECT count(*) FROM hub.stock_event").fetchone()[0]==0
print('Repeated runs, partial updates, tombstones, rollback, lunch links and NULL vs zero OK')
