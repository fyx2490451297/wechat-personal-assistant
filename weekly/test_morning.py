import sqlite3
import unittest
from morning import deliver, MEMBERS


class Morning(unittest.TestCase):
    def test_daily(self):
        db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        calls = []

        def send(mode, body, member):
            calls.append((mode,body,member))
            if len(calls)==1:
                raise TimeoutError()
            return {'state':'accepted'}

        for _ in range(2):
            self.assertFalse(deliver(db,'2026-01-01','first',send))
        self.assertTrue(deliver(db,'2026-01-02','second',send))
        self.assertEqual(calls,[('weather',text,agent) for text in ('first','second') for agent in MEMBERS])


if __name__=='__main__':
    unittest.main()
