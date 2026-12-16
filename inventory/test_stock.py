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
        self.apply('又买了1公斤大米')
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

    def test_patch_allowlist(self):
        api=Notion.__new__(Notion)
        calls=[]
        api.request=lambda *args:calls.append(args)
        api.update('1'*32,123400,None,False)
        self.assertEqual(calls[0][1:],('PATCH',{'properties':{'余量':{'number':123.4}}}))


if __name__=='__main__':
    unittest.main()
