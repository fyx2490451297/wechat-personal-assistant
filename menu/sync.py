"""Export the first weekly meal table only. No credentials in the export."""
import datetime as dt
import json
import os
from pathlib import Path
import re
import tempfile
import urllib.request
import urllib.parse

ROOT = Path('/var/lib/menusync')
OUT = Path('/var/lib/wechat-menu/week.json')


def text(parts):
    return ''.join(p['plain_text'] for p in parts).strip()


def parse(title, rows, notes):
    dates = re.findall(r'\d{4}-\d\d-\d\d', title)
    start, end = map(dt.date.fromisoformat, dates)
    if start.weekday() or (end-start).days != 6:
        raise ValueError('Expected Monday to Sunday')
    if rows[0][0] != '餐次' or len(rows[0]) != 8:
        raise ValueError('Unexpected menu layout')
    for i, header in enumerate(rows[0][1:]):
        if re.findall(r'\d+', header) != [str((start+dt.timedelta(days=i)).day)] or '周'+'一二三四五六日'[i] not in header:
            raise ValueError('Date mismatch')
    meals = {}
    for row in rows[1:]:
        if row[0] not in ('早餐','午餐','晚餐'):
            continue
        if len(row) != 8 or row[0] in meals:
            raise ValueError('Invalid meal row')
        meals[row[0]] = [x or '待定' for x in row[1:]]
    if len(meals) != 3:
        raise ValueError('Missing meals')
    breakfast = next((n for n in notes if n.startswith('早餐') and '默认' in n), '')
    lunch = next((n for n in notes if '便当' in n), '')
    return dict(start=str(start), end=str(end), meals=meals, breakfast=breakfast,
                lunch=lunch, updated=dt.datetime.now(dt.timezone.utc).isoformat())


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def sync():
    page = (ROOT/'page').read_text().strip()
    if not re.fullmatch('[0-9a-f]{32}', page):
        raise ValueError('Invalid page')
    token = (ROOT/'key').read_text().strip()
    opener = urllib.request.build_opener(NoRedirect)

    def get(path):
        request = urllib.request.Request('https://api.notion.com/v1/'+path, method='GET',
            headers={'Authorization':'Bearer '+token,'Notion-Version':'2025-09-03'})
        with opener.open(request, timeout=15) as response:
            return json.load(response)

    info = get('pages/'+page)
    if info.get('archived') or info.get('in_trash'):
        raise ValueError('Page archived')
    title = next(text(v['title']) for v in info['properties'].values() if v['type']=='title')
    blocks = get('blocks/'+page+'/children?page_size=100')['results']
    table = next(b for b in blocks if b['type']=='table')
    if not re.fullmatch('[0-9a-f-]{36}',table['id']):
        raise ValueError('Invalid table')
    children = get('blocks/'+table['id']+'/children?page_size=100')
    if children['has_more']:
        raise ValueError('Oversized table')
    rows = [[text(c) for c in b['table_row']['cells']] for b in children['results']]
    notes = [text(b['paragraph']['rich_text']) for b in blocks if b['type']=='paragraph']
    result = parse(title, rows, notes)
    with tempfile.NamedTemporaryFile(dir=OUT.parent, mode='w',delete=False) as f:
        json.dump(result, f, ensure_ascii=False)
        os.fchmod(f.fileno(),0o640)
    os.replace(f.name, OUT)


if __name__ == '__main__':
    sync()
