"""Synthetic readings only, never touches the live history."""
import sqlite3
import unittest
from fastapi import HTTPException
from metrics import record, usage
from monitor_api import series


class MetricsTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.execute('CREATE TABLE samples(t INTEGER PRIMARY KEY, body TEXT NOT NULL)')

    def test_cpu_and_pid_reuse(self):
        old = {(1,10):('ssh',100,1),(2,15):('ssh',500,2)}
        new = {(1,10):('ssh',130,3),(2,30):('ssh',600,4)}
        self.assertEqual(usage(old,new,1000),{'ssh':[3.0,7,2]})

    def test_rollups_gaps_and_retention(self):
        for t,n in [(10,1),(60,8),(120,6),(360,12)]:
            record(self.db,dict(t=t,cpu=n,temp=None,services={'home-ai':[0,n,1]}))
        rows = series(self.db,360,'24h','ram','home-ai')['points']
        self.assertEqual(rows,[(120,5,8,1,3),(360,12,12,12,1)])
        self.assertTrue(all(x[1] is None for x in series(self.db,360,'1h','temp','')['points']))
        self.assertTrue(all(x[4]==0 for x in series(self.db,360,'1h','cpu','ssh')['points']))
        record(self.db,dict(t=30*86400+121,cpu=7))
        self.assertEqual(self.db.execute('SELECT min(t) FROM samples').fetchone()[0],360)

    def test_allowlist(self):
        for params in [('2y','cpu',''),('1h','secret',''),('7d','temp','ssh'),('24h','cpu','unknown')]:
            with self.assertRaises(HTTPException):
                series(self.db,60,*params)


if __name__ == '__main__':
    unittest.main()
