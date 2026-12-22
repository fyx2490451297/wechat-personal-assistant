import copy
import re
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import menu_edit as edit


def cell(value):
    return [{'type':'text','text':{'content':value},'plain_text':value}]


class Menu(unittest.TestCase):
    def setUp(self):
        self.db=sqlite3.connect(':memory:')
        self.db.row_factory=sqlite3.Row
        self.addCleanup(self.db.close)
        d=tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        page=Path(d.name)/'page'
        page.write_text('a'*32)
        for name,path in [('PAGE',page),('SYNC',Path(__file__).parent.parent/'menu/sync.py')]:
            p=patch.object(edit,name,path)
            p.start()
            self.addCleanup(p.stop)
        cells=[['餐次']+['周'+w+' · '+str(i) for i,w in enumerate('一二三四五六日',21)]]
        cells+=[[k]+['原菜']*7 for k in ['早餐','午餐','晚餐']]
        self.rows=[dict(id=str(i)*36,last_edited_time='0',table_row={'cells':list(map(cell,row))})
                   for i,row in enumerate(cells)]
        self.writes=0
        self.msg=0
        self.timeout=False

    def request(self,path,method='GET',data=None):
        if method=='PATCH':
            self.assertEqual(path,'blocks/'+'3'*36)
            self.writes+=1
            self.rows[3]['last_edited_time']=str(self.writes)
            for c in data['table_row']['cells']:
                for part in c:
                    part['plain_text']=part['text']['content']
            self.rows[3]['table_row']=data['table_row']
            if self.timeout:
                raise TimeoutError()
        elif path.startswith('pages/'):
            return {'properties':{'name':{'type':'title','title':cell('2026-12-21 至 2026-12-27')}}}
        elif path.startswith('blocks/'+'a'*32):
            return {'results':[{'type':'table','id':'b'*36}]}
        else:
            return {'results':copy.deepcopy(self.rows),'has_more':False}

    def send(self,text,actor='main',mid=None):
        self.msg+=1
        return edit.handle(self.db,self,actor,mid or str(self.msg),text,'2026-12-21')

    def draft(self,text='改菜单:2026-12-22:晚餐:番茄汤'):
        return re.search(r'确认菜单 ([a-f0-9]{8})',self.send(text))[1]

    def test_confirm_once_and_undo(self):
        code=self.draft()
        self.assertEqual(self.writes,0)
        with self.assertRaises(edit.MenuError):
            self.send('确认菜单 '+code,'family-01')
        self.assertIn('已更新',self.send('确认菜单 '+code))
        self.assertIn('未重复',self.send('确认菜单 '+code))
        self.assertEqual(self.writes,1)
        self.assertEqual(self.rows[3]['table_row']['cells'][2],cell('番茄汤'))
        self.assertEqual(self.rows[3]['table_row']['cells'][1],cell('原菜'))
        self.send('确认菜单 '+self.draft('撤销菜单 '+code))
        self.assertEqual(self.rows[3]['table_row']['cells'][2],cell('原菜'))

    def test_conflict_cancel_expire(self):
        code=self.draft()
        self.send('取消菜单 '+code)
        self.send('确认菜单 '+code)
        code=self.draft()
        self.rows[3]['last_edited_time']='changed'
        with self.assertRaises(edit.MenuError):
            self.send('确认菜单 '+code)
        with patch.object(edit.time,'time',return_value=100):
            code=self.draft()
        self.assertIn('过期',self.send('确认菜单 '+code))
        self.assertEqual(self.writes,0)

    def test_unknown_result_never_retries(self):
        code=self.draft()
        self.timeout=True
        for _ in range(2):
            self.assertIn('待核对',self.send('确认菜单 '+code))
        self.assertEqual(self.writes,1)

    def test_invalid_scope(self):
        for q in ['改菜单:2026-12-28:午餐:面','改菜单:2026-12-20:晚餐:面','改菜单:2026-12-22:开销:面']:
            with self.assertRaises(edit.MenuError):
                self.send(q)
        self.rows[3]['table_row']['cells'][1][0]['type']='mention'
        with self.assertRaises(edit.MenuError):
            self.draft()
        self.assertEqual(self.writes,0)


if __name__=='__main__':
    unittest.main()
