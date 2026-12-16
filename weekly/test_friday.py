from datetime import date,datetime,timezone
from decimal import Decimal
from pathlib import Path
import tempfile
import unittest

from friday import archive,build,run,target,message

START=date(2026,12,21)


def fixture(start):
    stock={'米':dict(qty=Decimal(300),unit='克',reserved=0,incoming=0,
                    locked=False,expiry=None,floor=0,target=0)}
    rice=dict(items=[['米','100','克',[],[None]*3]],servings='1',tags='清淡',pack=True,minutes=30)
    return dict(grid=None,recipes={'饭':rice},cards=[]),stock,None


class Friday(unittest.TestCase):
    def test_calendar(self):
        def at(v):
            return target(datetime.fromisoformat(v).replace(tzinfo=timezone.utc))
        self.assertIsNone(at('2026-12-18T03:59'))
        self.assertEqual(at('2026-12-18T04:00'),START)
        self.assertEqual(at('2026-12-20T15:59'),START)
        self.assertIsNone(at('2026-12-20T16:00'))
        self.assertEqual(at('2027-01-01T04:00'),date(2027,1,4))

    def test_pair_and_dedup(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            db=archive(root/'weeks.db')
            self.addCleanup(db.close)
            sent=[]
            def notify(_,text,member):
                sent.append(member)
                if member=='main':
                    raise TimeoutError()
                return {'state':'accepted'}
            for _ in range(2):
                plan=run(db,START,fixture,lambda *_:[0]*5,notify,root=root,push=True)
            self.assertEqual(sent,['main','family-01'])
            self.assertEqual(db.execute('SELECT count(*) FROM plans').fetchone()[0],1)
            self.assertEqual(dict(db.execute('SELECT member,state FROM delivery')),
                             {'main':'uncertain','family-01':'accepted'})
            self.assertIn('周缺口1000克',message(plan))
            self.assertEqual(len(plan['menu']),7)
            self.assertEqual(sum('前晚便当' in d for d in plan['menu']),4)
            self.assertTrue((root/'latest.json').is_file())

    def test_fallback(self):
        data,stock,_=fixture(START)
        stock['米']['qty']=None
        plan=build(START,(data,stock,None),[],choose=lambda *_:[-1]*5)
        self.assertIn('规则',plan['mode'])
        self.assertIn('待盘点',''.join(plan['shopping']))
        self.assertNotIn('周缺口',''.join(plan['shopping']))

    def test_fixed(self):
        data,stock,_=fixture(START)
        data['grid']=[['餐次'],['早餐']+['早餐']*7,['午餐']+['午餐']*7,['晚餐']+['原菜']*7]
        plan=build(START,(data,stock,None),[],choose=lambda *_:self.fail())
        self.assertEqual(plan['dinners'],['原菜']*7)
        self.assertIn('待补',''.join(plan['shopping']))

    def test_policy(self):
        data,stock,_=fixture(START)
        data['recipes']['其他']=dict(data['recipes']['饭'],tags='不辣')
        plan=build(START,(data,stock,None),[],'|避开 清淡',lambda *_:[0]*5)
        self.assertEqual(plan['dinners'][:5],['其他']*5)


if __name__=='__main__':
    unittest.main()
