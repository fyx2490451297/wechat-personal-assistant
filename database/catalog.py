"""Import pinned FSANZ workbooks, never derive a missing nutrient."""
from decimal import Decimal
from hashlib import sha256
from pathlib import Path
import re
import sys

import openpyxl
import psycopg

RELEASE = 'FSANZ AFCD 3'
URL = 'https://www.foodstandards.gov.au/science-data/food-nutrient-databases/afcd/data-files'
DIGESTS = ('69aa096c45cb0699db60a9c544442312e9ff09af587b99c42dc78bc26f689629',
           '14cb3e73dbf58987b440e6299624c0fefd7a4e61591fc1f753995d9534e0efc9')
FIELDS = ('Energy with dietary fibre, equated (kJ)', 'Protein (g)', 'Fat, total (g)',
          'Available carbohydrate, without sugar alcohols (g)', 'Total dietary fibre (g)',
          'Sodium (Na) (mg)')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def workbook(path, digest, title):
    from io import BytesIO
    data = Path(path).read_bytes()
    require(sha256(data).hexdigest() == digest, 'Unexpected source checksum')
    book = openpyxl.load_workbook(BytesIO(data), read_only=True, data_only=True)
    try:
        rows = book.worksheets[1].values
        require(next(rows)[0] == title, 'Wrong release or reporting basis')
        next(rows)
        fields = [' '.join(str(s).split()) for s in next(rows)]
        require(fields[:4] == ['Public Food Key', 'Classification', 'Derivation', 'Food Name'],
                'Wrong food identity fields')
        data = {}
        for row in rows:
            key = row[0]
            if not any(row):
                continue
            require(re.fullmatch(r'F[0-9]{6}', key) and key not in data, 'Bad food key')
            data[key] = row
        require(len(data) == 1588, 'Incomplete AFCD release')
        return fields, data
    finally:
        book.close()


def nutrient(value):
    if value is None:
        return None
    require(type(value) in (float, int), 'Unexpected nutrient marker: ' + repr(value))
    result = Decimal(str(value))
    require(result.is_finite() and result >= 0, 'Invalid nutrient')
    return result


def extract(details, profiles):
    headers, foods = workbook(details, DIGESTS[0], 'Release 3 - Food details')
    require(headers[9:11] == ['Analysed Portion', 'Unanalysed Portion'], 'Portion fields')
    fields, values = workbook(profiles, DIGESTS[1], 'Release 3 - Nutrient profiles (per 100 g)')
    require(foods.keys() == values.keys(), 'Mismatched keys')
    indices = [fields.index(f) for f in FIELDS]
    conflicts = set()
    result = []
    for key, row in foods.items():
        v = values[key]
        require(row[3] == v[3], 'Mismatched identity ' + key)
        if str(row[1]) != str(v[1]) or row[2] != v[2]:
            conflicts.add(key)
            continue
        result.append((RELEASE, key, row[3], str(row[1]), row[9], row[10], row[2], row[5],
                       *(nutrient(v[i]) for i in indices)))
    require(conflicts == {'F003018', 'F002513', 'F001972', 'F009464'}, 'Review AFCD conflicts')
    names = []
    for line in Path(__file__).with_name('names.txt').read_text().splitlines():
        key, *labels = line.split()
        require(key in foods and key not in conflicts and labels, 'Invalid translation')
        names.extend((label, RELEASE, key, i == 0) for i, label in enumerate(labels))
    return result, names


def install(c, rows, names, release=RELEASE, url=URL, digests=DIGESTS, extra=()):
    c.execute('SELECT pg_advisory_xact_lock(510053)')
    c.execute('INSERT INTO hub.food_release(release,source_url,details_sha256,profiles_sha256) '
              'VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING', (release, url, *digests))
    require(c.execute('SELECT source_url,details_sha256,profiles_sha256 FROM hub.food_release '
                      'WHERE release=%s', (release,)).fetchone() == (url, *digests), 'Release drift')
    for table, data in [('food_reference', rows), ('food_name', names), *extra]:
        c.execute(f'CREATE TEMP TABLE incoming (LIKE hub.{table}) ON COMMIT DROP')
        with c.cursor().copy('COPY incoming FROM STDIN') as copy:
            for row in data:
                copy.write_row(row)
        c.execute(f'INSERT INTO hub.{table} SELECT * FROM incoming ON CONFLICT DO NOTHING')
        for left, right in [('incoming', 'hub.' + table), ('hub.' + table, 'incoming')]:
            require(c.execute(f'SELECT * FROM {left} WHERE release=%s EXCEPT ALL '
                              f'SELECT * FROM {right} WHERE release=%s LIMIT 1',
                              (release, release)).fetchone() is None, 'Data drift: ' + table)
        c.execute('DROP TABLE pg_temp.incoming')


if __name__ == '__main__':
    db, details, profiles = sys.argv[1:]
    require(re.fullmatch('familyhub(?:_test_[a-f0-9]{12})?', db), 'Unexpected database')
    rows, names = extract(details, profiles)
    with psycopg.connect(dbname=db, user='hub_owner', host='/var/run/postgresql') as c:
        install(c, rows, names)
    print(RELEASE, len(rows), 'verified foods,', len(names), 'Chinese lookup names')
