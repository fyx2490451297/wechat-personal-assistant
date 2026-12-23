import copy
import re
import tempfile
import unittest
from pathlib import Path
from stock import Inventory, Reject, Notion, line


class Fake:
    def __init__(self):
        self.data = {name:dict(id=name,name=name,qty=qty,unit=unit,version=1,date=None,floor=None)
            for name,qty,unit in [('大米',650000,'克'),('鸡蛋',8000,'枚'),('葱',None,'克'),
                                  ('三色糙米',0,'克'),('食用油',100000,'克')]}
        self.writes = []
        self.lose = False
        self.fail = None
        self.offline = False

    def rows(self):
        return copy.deepcopy(list(self.data.values()))

    def get(self,key):
        if self.offline:
            raise TimeoutError()
        return self.data[key].copy()

    def update(self,key,qty,date,change):
        self.writes.append(key)
        if self.fail==key:
            raise TimeoutError()
        r = self.data[key]
        r.update(qty=qty,date=date,version=r['version']+1)
        if self.lose:
            raise TimeoutError()


class Tests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path=Path(tmp.name)/'inventory.db'
        self.api=Fake()
        self.inv=Inventory(self.path,self.api)
        self.addCleanup(lambda:self.inv.db.close())
        self.i=0

    def send(self,q,actor='main',mid=None):
        self.i+=1
        return self.inv.handle(actor,mid or str(self.i),q)

    def draft(self,q,*args):
        return re.search('草稿 ([0-9a-f]{8})',self.send(q,*args))[1]

    def apply(self,q,actor='main'):
        return self.send('确认库存 '+self.draft(q,actor),actor)

    def test_mixed_batch(self):
        cmd='库存组合:入库大米2斤;入库鸡蛋10个;消耗鸡蛋3枚'
        code=self.draft(cmd,'main','sample')
        self.assertFalse(self.api.writes)
        self.assertIn(code,self.send(cmd,'main','sample'))
        with self.assertRaises(Reject):
            self.send('确认库存 '+code,'family-01')
        self.send('确认库存 '+code)
        self.assertEqual(self.api.data['鸡蛋']['qty'],15000)
        self.assertEqual(self.api.data['大米']['qty'],1650000)
        self.send('确认库存 '+code)
        self.assertEqual(len(self.api.writes),2)
        self.apply('撤销库存 '+code)
        self.assertEqual(self.api.data['鸡蛋']['qty'],8000)
        self.assertEqual(self.api.data['大米']['qty'],650000)

    def test_batch_rejections(self):
        for q in ['入库鸡蛋1枚;消耗鸡蛋10枚','盘点鸡蛋2枚;入库鸡蛋1枚','入库鸡蛋1枚;确认库存12345678','入库鸡蛋1克']:
            with self.assertRaises(Reject):
                self.send('库存组合:'+q)
        self.assertEqual(self.api.writes,[])

    def test_order_partial_and_pending(self):
        q='库存图片:在途大米500克;在途陌生商品50克;在途鸡蛋2枚;在途大米300克'
        result=self.send(q)
        self.assertIn('未纳入草稿',result)
        self.assertIn('陌生商品',result)
        code=re.search('草稿 ([0-9a-f]{8})',result)[1]
        self.assertEqual(self.inv.item('大米')['incoming'],0)
        with self.assertRaises(Reject):
            self.send('确认库存 '+code,'family-01')
        self.send('确认库存 '+code)
        self.send('确认库存 '+code)
        self.assertEqual(self.inv.item('大米')['incoming'],800000)
        self.assertEqual(self.inv.item('鸡蛋')['incoming'],2000)
        self.assertEqual(self.api.writes,[])
        self.assertEqual(self.api.data['大米']['qty'],650000)

    def test_replace_order_preview(self):
        q='库存图片:入库大米10克'
        code=re.search('草稿 ([0-9a-f]{8})',self.send(q))[1]
        prefix='库存图片:合并'+code+':'
        merged=prefix+';'.join(['入库大米10克']*12)
        with self.assertRaises(Reject):
            self.send(merged,'family-01')
        with self.assertRaises(Reject):
            self.send(merged+';入库鸡蛋1枚')
        self.assertIn('未记账',self.send(prefix+'入库陌生商品50克'))
        new=re.search('草稿 ([0-9a-f]{8})',self.send(merged))[1]
        with self.assertRaises(Reject):
            self.send(merged)
        self.assertEqual(self.inv.db.execute('select state from event where code=?',(code,)).fetchone()[0],'取消')
        self.assertEqual(self.api.writes,[])
        self.send('确认库存 '+new)
        self.assertEqual(self.api.data['大米']['qty'],770000)

    def test_order_invalid_or_unknown(self):
        for q in ['库存图片:消耗大米2克','库存图片:入库鸡蛋1枚;在途大米100克']:
            with self.assertRaises(Reject):
                self.send(q)
        self.assertIn('未记账',self.send('库存图片:入库鸡蛋200克'))
        self.assertEqual(self.api.writes,[])

    def test_shared(self):
        code=self.draft('入库大米1.5公斤','main','msg')
        self.assertIn(code,self.send('入库大米1.5公斤','main','msg'))
        self.assertFalse(self.api.writes)
        with self.assertRaises(Reject):
            self.send('确认库存'+code,'family-01')
        self.send('确认库存'+code)
        self.inv.db.close()
        self.inv=Inventory(self.path,self.api)
        self.assertIn('未重复',self.send('确认库存'+code))
        self.assertIn('2150克',self.send('白米还有多少','family-01'))
        self.assertEqual(len(self.api.writes),1)

    def test_conflict(self):
        a=self.draft('入库大米1斤')
        b=self.draft('消耗大米200克','family-01')
        self.send('确认库存'+a)
        self.assertIn('重新预览',self.send('确认库存'+b,'family-01'))
        c=self.draft('盘点大米0克')
        self.api.data['大米']['qty']=777000
        self.assertIn('重新预览',self.send('确认库存'+c))
        self.assertEqual(len(self.api.writes),1)

    def test_unknown_and_units(self):
        for q in ['入库葱1克','消耗大米651克','入库食用油1升','入库鸡蛋0.5枚','入库米1公斤','入库鸡蛋-1枚','入库牛奶2升']:
            with self.assertRaises(Reject,msg=q):
                self.send(q)
        self.assertIn('葱 未盘点',self.send('补货清单'))
        self.apply('盘点葱0克')
        self.assertIn('葱 0克',self.send('库存葱'))
        self.assertNotIn('葱 未盘点',self.send('补货清单'))

    def test_incoming_and_reserve(self):
        self.api.data['大米']['floor']=300000
        self.apply('预留大米480克')
        self.assertIn('缺130克',self.send('补货清单'))
        self.apply('在途1公斤大米')
        self.assertNotIn('缺130克',self.send('补货清单'))
        self.assertEqual(self.api.writes,[])
        self.apply('收货大米500克')
        self.assertIn('在途500克',self.send('库存大米'))
        self.assertIn('1150克',self.send('库存大米'))
        self.apply('取消在途大米500克')
        self.apply('预留大米0克')
        self.assertNotIn('预留',self.send('库存大米').splitlines()[1])

    def test_same_pot(self):
        self.apply('预留大米200克')
        q='做饭 晚餐 大米150克、鸡蛋2个'
        b=self.draft(q,'family-01')
        self.apply(q)
        self.assertIn('预留50克',self.send('库存大米'))
        with self.assertRaises(Reject):
            self.send('确认库存'+b,'family-01')
        with self.assertRaises(Reject):
            self.send(q,'family-01')
        self.assertEqual(len(self.api.writes),2)

    def test_recovery(self):
        self.api.lose=True
        self.assertIn('完成',self.apply('入库大米1斤'))
        self.assertEqual(len(self.api.writes),1)
        self.api.fail='鸡蛋'
        code=self.draft('做饭 一锅 大米200克、鸡蛋1枚')
        self.assertIn('待核对',self.send('确认库存'+code))
        with self.assertRaises(Reject):
            self.send('报损鸡蛋1枚')
        self.api.data['鸡蛋']['qty']=7000
        self.assertIn('完成',self.send('核对库存'+code))
        self.send('确认库存'+code)
        self.assertEqual(len(self.api.writes),3)

    def test_reverse(self):
        code=self.draft('报损鸡蛋1枚')
        self.send('确认库存'+code)
        self.apply('冲销库存'+code)
        self.assertIn('鸡蛋 8枚',self.send('库存鸡蛋'))
        with self.assertRaises(Reject):
            self.send('冲销库存'+code)

    def test_expired(self):
        code=self.draft('家里还有650克白米')
        with self.inv.db:
            self.inv.db.execute('UPDATE event SET created=0')
        with self.assertRaises(Reject):
            self.send('确认库存'+code)
        self.send('取消库存'+code)
        self.send('确认库存'+code)
        self.assertFalse(self.api.writes)

    def test_manual_review(self):
        self.api.fail='鸡蛋'
        code=self.draft('报损鸡蛋1枚')
        self.send('确认库存'+code)
        self.assertIn('保留现存库存',self.send('核对库存'+code))
        with self.assertRaises(Reject):
            self.send('保留现存库存'+code,'family-01')
        self.send('保留现存库存'+code)
        self.assertEqual(self.api.writes,['鸡蛋'])
        self.assertIn('鸡蛋 8枚',self.send('鸡蛋还剩几个'))
        self.draft('报损鸡蛋1枚')

    def plan(self):
        from unittest.mock import patch
        plan=dict(version=1,vid='one',portions='2',items=[
            dict(label='稻米',quantity='150.000',unit='克',names=['稻米','大米']),
            dict(label='鸡蛋',quantity='2.000',unit='枚',names=['鸡蛋'])])
        fake=patch('stock.recipe_plan',return_value=plan)
        fake.start()
        self.addCleanup(fake.stop)
        return plan

    def test_recipe_cooking(self):
        self.plan()
        self.apply('预留大米300克')
        q='做饭 蛋饭 3人'
        first=self.draft(q,'family-01')
        view=self.send(q)
        self.assertIn('大米225克',view)
        self.assertIn('鸡蛋 3枚',view)
        self.assertIn('预留300克 → 75克',view)
        code=re.search('草稿 ([0-9a-f]{8})',view)[1]
        self.assertFalse(self.api.writes)
        with self.assertRaises(Reject):
            self.send('确认库存 '+code,'family-01')
        self.assertIn('完成',self.send('确认库存 '+code))
        self.assertIn('未重复',self.send('确认库存 '+code))
        with self.assertRaises(Reject):
            self.send('确认库存 '+first,'family-01')
        with self.assertRaises(Reject):
            self.send('做饭 蛋饭 1人')
        self.assertIn('不再扣料',self.send('做饭 便当 '+code,'family-01'))
        self.assertEqual(self.api.writes,['大米','鸡蛋'])
        self.assertEqual(self.api.data['大米']['qty'],425000)
        self.assertEqual(self.api.data['鸡蛋']['qty'],5000)
        self.assertIn('取消',self.send('取消库存 '+self.draft(q+' #第二锅')))
        self.apply('冲销库存 '+code)
        self.assertEqual(self.api.data['大米']['qty'],650000)
        self.assertEqual(self.inv.item('大米')['reserved'],300000)

    def test_recipe_blockers(self):
        p=self.plan()
        q='做饭 蛋饭 3人'
        self.assertIn('缺',self.send('做饭 蛋饭 12人'))
        for fix in ['1=葱1克','1=米100克','1=大米1升','2=鸡蛋1.5枚','2=鸡蛋0枚','1=大米999克']:
            self.assertIn('整锅未扣',self.send(q+'｜'+fix))
        p['items'][1]['quantity']='1'
        self.assertIn('非整数',self.send(q))
        code=self.draft(q+'｜2=2枚')
        p['vid']='two'
        with self.assertRaisesRegex(Reject,'菜谱版本'):
            self.send('确认库存 '+code)
        self.assertFalse(self.api.writes)

    def test_recipe_revision_and_merge(self):
        p=self.plan()
        q='做饭 蛋饭 2人'
        p['items'].append(dict(label='大米',quantity='50',unit='克',names=[]))
        first=self.draft(q)
        code=self.draft(q+'｜1=大米160克｜2=鸡蛋1枚')
        self.assertIn('取消',self.send('确认库存 '+first))
        self.assertEqual(self.api.writes,[])
        self.send('确认库存 '+code)
        self.assertEqual(self.api.writes,['大米','鸡蛋'])
        self.assertEqual(self.api.data['大米']['qty'],440000)
        self.assertEqual(self.api.data['鸡蛋']['qty'],7000)

    def test_recipe_partial_and_conflict(self):
        self.plan()
        q='做饭 蛋饭 2人'
        code=self.draft(q)
        self.api.data['鸡蛋']['qty']=5000
        self.assertIn('变动',self.send('确认库存 '+code))
        self.assertFalse(self.api.writes)
        self.api.fail='鸡蛋'
        code=self.draft(q)
        self.assertIn('待核对',self.send('确认库存 '+code))
        self.assertIn('未重复',self.send('确认库存 '+code))
        with self.assertRaises(Reject):
            self.send(q,'family-01')
        self.assertEqual(self.api.writes,['大米','鸡蛋'])

    def test_stocktake(self):
        self.assertIn('只校准',self.send('盘点冰箱'))
        self.apply('盘点冰箱：鸡蛋还剩6个，大米0.5公斤')
        self.assertEqual(self.api.data['鸡蛋']['qty'],6000)
        self.assertEqual(self.api.data['大米']['qty'],500000)
        self.assertEqual(len(self.api.writes),2)
        self.apply('鸡蛋吃完了')
        self.assertEqual(self.api.data['鸡蛋']['qty'],0)
        self.apply('鸡蛋还剩8个')
        self.assertEqual(self.api.data['鸡蛋']['qty'],8000)
        for q in ['盘点冰箱 鸡蛋1个、鸡蛋2枚','大米还剩3个','鸡蛋还剩-1个','鸡蛋还剩0.5个','米用完了']:
            with self.assertRaises(Reject,msg=q):
                self.send(q)
        self.assertEqual(len(self.api.writes),4)

    def test_purchase_and_loss(self):
        for q in ['买了500克大米','又买了大米1斤']:
            self.assertIn('已到家',self.send(q))
            self.apply(q)
        self.assertEqual(self.api.data['大米']['qty'],1650000)
        self.apply('在途大米1斤')
        with self.assertRaises(Reject):
            self.send('买了1斤大米')
        self.apply('预留鸡蛋4枚')
        self.apply('今天多用了2个鸡蛋')
        self.apply('扔掉了1个鸡蛋')
        self.assertEqual(self.inv.item('鸡蛋')['reserved'],2000)
        self.assertEqual(self.api.data['鸡蛋']['qty'],5000)

    def test_history(self):
        self.apply('做饭 晚餐 大米100克、鸡蛋1个')
        self.apply('今天多用了2个鸡蛋')
        self.apply('扔掉了1个鸡蛋')
        for _ in range(7):
            self.apply('消耗大米1克')
        h=self.send('查看鸡蛋的消耗记录','family-01')
        self.assertIn('补扣',h)
        self.assertIn('做饭',h)
        self.assertNotIn('报损',h)
        self.assertNotIn('大米',h)
        self.assertIn('报损',self.send('鸡蛋库存流水'))
        self.assertEqual(self.send('白米库存流水').count('[完成]'),6)

    def test_last_by_execution(self):
        a=self.draft('今天多用了2个鸡蛋')
        self.apply('消耗大米50克')
        self.send('确认库存'+a)
        self.apply('报损大米1克','family-01')
        self.inv.db.close()
        self.inv=Inventory(self.path,self.api)
        undo=self.draft('撤销上次库存操作')
        self.assertEqual(self.api.data['鸡蛋']['qty'],6000)
        with self.assertRaises(Reject):
            self.send('确认库存'+undo,'family-01')
        self.send('确认库存'+undo)
        self.assertEqual(self.api.data['鸡蛋']['qty'],8000)
        self.assertEqual(self.api.data['大米']['qty'],599000)
        with self.assertRaises(Reject):
            self.send('撤销上次库存操作')

    def test_last_conflict(self):
        self.apply('鸡蛋还剩7个')
        u=self.draft('撤销上次库存操作')
        self.apply('鸡蛋还剩6个','family-01')
        self.assertIn('变动',self.send('确认库存'+u))
        with self.assertRaises(Reject):
            self.send('撤销上次库存操作')
        self.assertEqual(self.api.data['鸡蛋']['qty'],6000)

    def test_patch_allowlist(self):
        api=Notion.__new__(Notion)
        calls=[]
        api.request=lambda *args:calls.append(args)
        api.update('1'*32,123400,None,False)
        self.assertEqual(calls[0][1:],('PATCH',{'properties':{'余量':{'number':123.4}}}))


if __name__=='__main__':
    unittest.main()
