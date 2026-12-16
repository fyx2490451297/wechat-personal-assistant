"""Exercise the private recipe socket, SQLite and ingredient resolution offline."""
import importlib.util
import re
import sys
import threading
import tempfile
import uuid
import socketserver
from pathlib import Path

db=sys.argv[1]
if not re.fullmatch('familyhub_test_[a-f0-9]{12}',db):
    raise ValueError('Disposable database required')


def load(name):
    spec=importlib.util.spec_from_file_location(name,Path(__file__).with_name(name+'.py'))
    mod=importlib.util.module_from_spec(spec)
    sys.modules[name]=mod
    spec.loader.exec_module(mod)
    return mod


recipes=load('recipes')
stock=load('stock')
fake=load('test_stock').Fake()
real=recipes.reply
recipes.reply=lambda data:real(data,db)
name='测试'+uuid.uuid4().hex[:8]
def chat(text):
    return recipes.reply(dict(actor='main',text=text,mid=str(uuid.uuid4())))


draft=chat('创建菜谱 '+name+'｜2人｜稻米150克，鸡蛋2枚=100克｜煮熟')
assert '已保存' in chat(re.search(r'确认菜谱 \d{8}',draft)[0])
with tempfile.TemporaryDirectory() as folder:
    addr=folder+'/control'
    inv=stock.Inventory(folder+'/events.db',fake)
    def send(text,member='main'):
        return inv.handle(member,str(uuid.uuid4()),text)
    with socketserver.UnixStreamServer(addr,recipes.Request) as service:
        worker=threading.Thread(target=service.serve_forever,daemon=True)
        worker.start()
        call=stock.recipe_plan
        stock.recipe_plan=lambda dish:call(dish,addr)
        view=send('做饭 '+name+' 3人')
        assert '大米225克' in view and '鸡蛋 3枚' in view and not fake.writes,view
        code=re.search(r'确认库存 ([a-f0-9]{8})',view)[1]
        assert '完成' in send('确认库存 '+code)
        assert '不再扣料' in send('做饭 便当 '+code,'family-01')
        assert fake.writes==['大米','鸡蛋']
        assert fake.data['大米']['qty']==425000 and fake.data['鸡蛋']['qty']==5000
        service.shutdown()
        worker.join()
    inv.db.close()
print('Temporary DB -> local recipe socket -> inventory preview -> simulated writes -> packed meal OK')
