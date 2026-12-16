from datetime import date, timedelta
from decimal import Decimal as D
import unittest
from planner import options, render, bill


class Weekly(unittest.TestCase):
    def test_expiring_priority(self):
        self.stock['乙']=dict(self.row,expiry=self.cfg['start'])
        self.data['recipes']['乙菜']=dict(self.dish,items=[['乙','60','克',[],['100','8','1']]])
        self.assertIn('晚乙菜',render(self.cfg,self.data,self.stock).splitlines()[1])
        self.cfg['expiry']['乙']=self.today
        self.assertIn('晚甲菜',render(self.cfg,self.data,self.stock).splitlines()[1])

    def test_budget_and_nutrients(self):
        self.row.update(qty=D(0),floor=0)
        self.stock['乙']=dict(self.row)
        self.data['recipes']['乙菜']=dict(self.dish,items=[['乙','90','克',[],['100','12','1']]])
        self.cfg['budget']=D(5)
        self.cfg['prices']={'甲':(100,'克',10),'乙':(100,'克',4)}
        self.cfg['prefer']=['甲菜']
        self.assertIn('晚乙菜',render(self.cfg,self.data,self.stock).splitlines()[1])
        self.cfg['prices']['甲']=(100,'克',4)
        self.cfg['prefer']=[]
        self.assertIn('晚乙菜',render(self.cfg,self.data,self.stock).splitlines()[1])

    def setUp(self):
        self.today=date(2026,1,1)
        self.cfg=options('智能排餐',self.today)
        self.row=dict(qty=D(650),unit='克',floor=D(300),target=0,reserved=0,incoming=0,locked=None)
        self.stock={'甲':self.row}
        self.dish=dict(tags='清淡',minutes=20,pack=True,servings='3',
                       items=[['甲','90','克',[],['120','8','3']]])
        self.data=dict(grid=None,recipes={'甲菜':self.dish})

    def test_target(self):
        self.cfg['prices']['甲']=(1000,'克',D('5.5'))
        lines,cost,*_=bill({'甲':[(0,D(480),'克')]},self.stock,self.cfg)
        self.assertIn('周缺口130克，1包',lines[0])
        self.assertEqual(cost,D('5.5'))

    def test_arrival(self):
        self.row.update(incoming=1000,floor=0)
        needs={'甲':[(0,D(720),'克')]}
        self.assertIn('周缺口70克',bill(needs,self.stock,self.cfg)[0][0])
        self.cfg['arrival']['甲']=self.cfg['start']+timedelta(days=4)
        self.assertIn('周缺口70克',bill(needs,self.stock,self.cfg)[0][0])
        self.cfg['arrival']['甲']=self.cfg['start']
        self.assertIn('够用',bill(needs,self.stock,self.cfg)[0][0])

    def test_expired_and_reserved(self):
        self.row.update(reserved=200,floor=0)
        self.cfg['expiry']['甲']=self.cfg['start']
        lines=bill({'甲':[(0,500,'克'),(1,80,'克')]},self.stock,self.cfg)[0]
        self.assertIn('周缺口130克',lines[0])
        self.row['qty']=None
        self.assertIn('待盘点',bill({'甲':[(0,50,'克')]},self.stock,self.cfg)[0][0])

    def test_packed(self):
        result=render(self.cfg,self.data,self.stock)
        self.assertEqual(result.count('前晚便当'),4)
        self.assertIn('周日晚',result.replace(' 早待定｜午待定｜',''))
        self.cfg['shopping']=True
        self.assertIn('甲 需390克',render(self.cfg,self.data,self.stock))

    def test_preferences(self):
        self.data['recipes']['乙菜']=dict(self.dish,tags='香辣')
        self.cfg['prefer']=['香辣']
        self.assertIn('晚乙菜',render(self.cfg,self.data,self.stock).splitlines()[1])
        self.cfg['avoid']=['香辣']
        self.assertNotIn('晚乙菜',render(self.cfg,self.data,self.stock))
        self.dish['pack']=False
        self.assertIn('晚待定',render(self.cfg,self.data,self.stock).splitlines()[1])

    def test_cards(self):
        data=dict(grid=None,recipes={},cards=[dict(name="甲菜",terms="甲",packed=True,order=0),dict(name="乙菜",terms="乙",packed=False,order=1)])
        result=render(self.cfg,data,self.stock)
        self.assertIn("周五晚 乙菜",result)
        self.assertEqual(result.count("甲菜"),1)
        self.cfg["avoid"]=["甲"]
        self.assertNotIn("甲菜",render(self.cfg,data,self.stock))

    def test_options(self):
        cfg=options('重新排餐 2026-01-12|报价 甲 500克 4.5元|预算 10|到货 甲 周五',self.today)
        self.assertEqual(cfg['arrival']['甲'],date(2026,1,16))
        with self.assertRaises(ValueError):
            options('智能排餐 2026-01-06',self.today)
        with self.assertRaises(ValueError):
            options('智能排餐|报价 甲 0克 5',self.today)

    def test_fixed(self):
        self.data['grid']=[['餐次'],['晚餐']+['甲菜']*5+['外食','待定'],['午餐','食堂']+['甲菜']*4+['外食','待定']]
        self.cfg['shopping']=True
        snapshot=dict(grid=self.data['grid'],needs=[(0,'乙',720,'克')],purchase=['保留原单'])
        result=render(self.cfg,self.data,self.stock,snapshot)
        self.assertIn('甲 需390克',result)
        self.assertIn('乙 需720克',result)
        self.assertIn('保留原单',result)
        snapshot['grid']=[]
        self.assertNotIn('保留原单',render(self.cfg,self.data,self.stock,snapshot))


if __name__=='__main__':
    unittest.main()
