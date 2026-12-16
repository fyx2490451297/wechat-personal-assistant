"""Disposable restored database only. No WeChat traffic."""
from pathlib import Path
import re
import runpy
import sys
import uuid
import psycopg

db=sys.argv[1]
if not re.fullmatch('familyhub_test_[a-f0-9]{12}',db):
    raise ValueError('Disposable database required')
reply=runpy.run_path(str(Path(__file__).with_name('recipes.py')))['reply']
a,b=['family-'+uuid.uuid4().hex[:12] for _ in range(2)]
name='测试'+uuid.uuid4().hex[:6]


def send(q,user=a,mid=None):
    result=reply(dict(actor=user,text=q,mid=mid or str(uuid.uuid4())),db)
    assert result
    return result


def token(result):
    code=re.search(r'确认菜谱 (\d{8})',result)
    assert code,result
    return code[0]


with psycopg.connect(dbname=db,host='/var/run/postgresql') as c:
    def counts():
        return c.execute('SELECT (SELECT count(*) FROM hub.stock_event),(SELECT count(*) FROM hub.stock_lot)').fetchone()
    before=counts()
    assert '鲜香菇' in send('查食材 香菇')
    assert '无效' in send('菜谱列表','invalid')
    create=f'创建菜谱 {name}｜2人｜番茄300克，鸡蛋2枚=100克｜切块；炒蛋；合炒｜偏好 少盐｜图片 https://example.org/sample.png'
    preview=send(create,mid='same')
    assert '每份估算' in preview and '少盐' in preview and 'sample.png' in preview,preview
    code=token(preview)
    assert token(send(create,mid='same'))==code
    assert code in send('查看菜谱草稿')
    assert code not in send('查看菜谱草稿',b)
    assert '未找到' in send(code,b)
    assert '未找到' in send('菜谱 '+name,b)
    assert '已保存' in send(code)
    assert '未重复' in send(code)
    assert code not in send('查看菜谱草稿')
    assert name in send('搜索菜谱 '+name,b)
    result=send('菜谱 '+name+' 3人',b)
    assert '番茄450克' in result and '鸡蛋3枚' in result and '可食150克' in result,result
    assert re.search('每份估算.*',preview)[0]==re.search('每份估算.*',result)[0]
    assert '私人评分' in send('菜谱评分 '+name+' 5 很好',b)
    assert '很好' in send('查询菜谱 '+name,b) and '很好' not in send('菜谱 '+name)
    assert 'F003729' in send('菜谱来源 '+name)
    week=reply({"weekly":"2027-01-04"},db)
    assert week["recipes"][name]["items"][1][4][0] is not None
    assert "tags" in week["recipes"][name] and "author" not in week["recipes"][name]
    plan=reply({'cooking':name},db)
    assert set(plan)=={'version','vid','portions','items'}
    assert plan['portions']=='2' and plan['version']==1
    assert plan['items'][1]['unit']=='枚' and plan['items'][1]['quantity']=='2.000'
    assert '西红柿' in plan['items'][0]['names']
    assert '未找到' in reply({'cooking':name+'不存在'},db)
    change='修改菜谱 '+name+'｜步骤 新做法'
    first=token(send(change))
    second=token(send(change,b))
    assert 'v2' in send(second,b)
    assert '已变更' in send(first)
    assert '新做法' in send('菜谱 '+name)
    assert '切块' in send('菜谱 '+name+' v1') and '很好' in send('菜谱 '+name+' v1',b)
    preview=send('修改菜谱 '+name+'｜食材 鸡蛋2枚，香菇100克')
    assert '未合计' in preview and '缺净重' in preview and '未匹配' in preview,preview
    cmd=token(preview)
    assert '取消' in send(cmd.replace('确认','取消'))
    assert '未找到' in send(cmd)
    assert '可利用碳水未知' in send('修改菜谱 '+name+'｜食材 大米1公斤')
    assert '无效' in send('修改菜谱 '+name+'｜食材 鸡蛋0克')
    assert '不能超过' in send('修改菜谱 '+name+'｜食材 鸡蛋100克=120克')
    original=c.execute("""SELECT r.name,v.id FROM hub.recipe r JOIN hub.recipe_version v ON r.id=v.recipe_id
        JOIN hub.notion_active a ON a.entity='recipe' AND a.local_id=r.id
        WHERE NOT EXISTS (SELECT FROM hub.recipe x WHERE x.family_owned AND x.name=r.name)
        AND r.name !~ '[[:space:]]' LIMIT 1""").fetchone()
    if original:
        n,vid=original
        original_row=c.execute('SELECT * FROM hub.recipe_version WHERE id=%s',(vid,)).fetchone()
        assert 'v1' in send(token(send('修改菜谱 '+n+'｜2人｜食材 鸡蛋100克')))
        assert '家庭 v1' in send('菜谱 '+n,b)
        assert original_row==c.execute('SELECT * FROM hub.recipe_version WHERE id=%s',(vid,)).fetchone()
    imported=name+'导入'
    data=dict(actor=a,mid='import',text=f'创建菜谱 {imported}｜2人｜鸡蛋2枚，番茄300克｜切块；炒熟')
    assert '不匹配' in reply(dict(data,origins=['AI建议']),db)
    assert '来源无效' in reply(dict(data,text=code,origins=[]),db)
    preview=reply(dict(data,origins=['截图识别','AI建议']),db)
    assert '截图识别' in preview and 'AI建议' in preview and '未合计' in preview,preview
    assert '未找到' in send(token(preview),b)
    assert '已保存' in send(token(preview))
    assert '截图识别' in send('菜谱 '+imported,b)
    send(token(send('修改菜谱 '+imported+'｜步骤 切碎')))
    assert 'AI建议' in send('菜谱 '+imported)
    send(token(send('修改菜谱 '+imported+'｜食材 鸡蛋3枚')))
    assert '用户填写' in send('菜谱 '+imported) and 'AI建议' not in send('菜谱 '+imported)
    assert 'AI建议' in send('菜谱 '+imported+' v1')
    assert before==counts()
    print('Shared create/edit, confirmation isolation, conflict, history, private ratings, provenance and scaling OK')
