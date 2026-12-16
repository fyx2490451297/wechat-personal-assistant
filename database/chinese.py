"""Private household reference snapshot. Do not redistribute source pages."""
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import sys

import psycopg
from psycopg.types.json import Jsonb

root = Path(__file__).resolve().parent
catalog = runpy.run_path(str(root / 'catalog.py'))
require = catalog['require']
release = '中国食物成分表 · 查询平台快照 2026-12-16'
base = 'https://nlc.chinanutri.cn/fq/'
fields = ['食部(Edible)', '能量(Energy)', '蛋白质(Protein)', '脂肪(Fat)',
          '碳水化合物(CHO)', '总膳食纤维(Dietary fiber)', '钠(Na)']


def number(raw, unit):
    if raw in ('', '—', 'Tr', 'un'):
        return None
    match = re.fullmatch(r'([0-9]+(?:\.[0-9]+)?)' + unit, raw)
    require(match, 'Unexpected quantity ' + raw)
    return Decimal(match[1])


def extract(folder):
    rows, names, pages = [], [], []
    labels = (root / 'chinese.txt').read_bytes()
    for line in labels.decode().splitlines():
        code, title, *choices = line.split()
        require(code.isdecimal() and choices, 'Invalid food ID or labels')
        key = 'CN' + code
        html = (folder / (code + '.html')).read_text(encoding='utf-8')
        require('<h1>' + title + '</h1>' in html and '营养成分（每100克）' in html, key)
        category, = re.findall(r'食物类：([^<]+)</span>', html)
        data = {}
        for name in fields:
            value, = re.findall(r'class="td_left">' + re.escape(name) +
                                r'</td>\s*<td>([^<]*)</td>', html)
            data[name] = value.strip()
        digest = sha256(json.dumps([code, title, category, data], sort_keys=True).encode()).hexdigest()
        edible, energy, protein, fat, cho, fibre, sodium = [
            number(data[k], u) for k, u in zip(fields, ['%', 'kJ', 'g', 'g', 'g', 'g', 'mg'])]
        require(edible is None or edible <= 100, key)
        rows.append((release, key, title, category, None if edible is None else data[fields[0]],
                     None, '中国食物成分表（平台未逐项注明测定方法）', None,
                     energy, protein, fat, None, fibre, sodium))
        pages.append((release, key, base + 'foodinfo/' + code + '.html', digest, cho, Jsonb(data)))
        names.extend((name, release, key, i == 0) for i, name in enumerate(choices))
    digest = sha256(''.join(p[3] for p in pages).encode()).hexdigest()
    require(len(rows) == 61 and digest == 'be684f10c9bc8ee6d9691b2b54c686d52181d981f5b6a81135d808425bb61bbd', 'Review source differences ' + digest)
    return rows, names, pages, (sha256(labels).hexdigest(), digest)


if __name__ == '__main__':
    db, folder, details, profiles = sys.argv[1:]
    require(re.fullmatch('familyhub(?:_test_[a-f0-9]{12})?', db), 'Unexpected database')
    rows, names, pages, digests = extract(Path(folder))
    afcd = catalog['extract'](details, profiles)
    with psycopg.connect(dbname=db, user='hub_owner', host='/var/run/postgresql') as c:
        catalog['install'](c, *afcd)
        catalog['install'](c, rows, names, release, base, digests, [('food_page', pages)])
    print(len(rows), 'CN foods,', len(names) + len(afcd[1]), 'total lookup names')
