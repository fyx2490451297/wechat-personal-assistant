"""Run locally with python3 -B dashboard/test_public.py."""
import unittest
import public


class Access(unittest.TestCase):
    def setUp(self):
        public.sessions.clear()
        public.codes.clear()
        self.url = 'https://test.invalid'

    def issue(self, actor):
        public.issue(actor, self.url, 0)
        return public.codes[actor][1]

    def test_bound_and_expiring(self):
        public.issue('family-02', self.url, 0)
        self.assertFalse(public.codes)
        code = self.issue('main')
        self.assertIsNone(public.redeem(code, self.url + '.other', 1))
        self.assertIsNone(public.redeem(code, self.url, 300))

    def test_single_use_and_revocation(self):
        a = self.issue('main')
        b = self.issue('family-01')
        first = public.redeem(a, self.url, 1)
        second = public.redeem(b, self.url, 1)
        self.assertIsNone(public.redeem(a, self.url, 2))
        public.revoke('main')
        self.assertNotIn(first, public.sessions)
        self.assertIn(second, public.sessions)


if __name__ == '__main__':
    unittest.main()
