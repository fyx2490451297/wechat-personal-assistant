import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import sync


class ExportTest(unittest.TestCase):
    def setUp(self):
        self.rows = [['餐次'] + [f'周{d} · {i}' for i,d in enumerate('一二三四五六日',21)]]
        for name in ['早餐','午餐','晚餐','开销']:
            self.rows.append([name]+['示例']*7)
        self.title = '菜单与做法｜2026-12-21 至 2026-12-27'

    def test_bad_date_and_shape(self):
        with self.assertRaises(ValueError):
            sync.parse(self.title,self.rows[:3],[])
        self.rows[0][1]='周一 · 20'
        with self.assertRaises(ValueError):
            sync.parse(self.title,self.rows,[])

    def test_read_only(self):
        import io
        def rich(t):
            return [{'plain_text':t}]
        pages = [
            {'properties':{'title':{'type':'title','title':rich(self.title)}}},
            {'results':[{'type':'table','id':'a'*36}]},
            {'has_more':False,'results':[{'table_row':{'cells':[rich(c) for c in row]}} for row in self.rows]},
        ]
        def read(req,timeout):
            self.assertEqual(req.get_method(),'GET')
            self.assertTrue(req.full_url.startswith('https://api.notion.com/v1/'))
            return io.BytesIO(json.dumps(pages.pop(0)).encode())
        with tempfile.TemporaryDirectory() as tmp, patch.object(sync.urllib.request,'build_opener') as op:
            root=Path(tmp)
            (root/'key').write_text('mock')
            (root/'page').write_text('a'*32)
            op.return_value.open.side_effect=read
            with patch.object(sync,'ROOT',root),patch.object(sync,'OUT',root/'week.json'):
                sync.sync()
                saved=sync.OUT.read_text()
                self.assertNotIn('开销',saved)
                self.assertNotIn('mock',saved)
                op.return_value.open.side_effect=TimeoutError()
                with self.assertRaises(TimeoutError):
                    sync.sync()
                self.assertEqual(saved,sync.OUT.read_text())


if __name__=='__main__':
    unittest.main()
