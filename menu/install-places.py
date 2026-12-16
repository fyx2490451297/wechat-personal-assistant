"""Install the QWeather China City List locally for weather geocoding."""
import csv
import hashlib
import io
import json
from pathlib import Path
import urllib.request

url='https://raw.githubusercontent.com/qwd/LocationList/master/China-City-List-latest.csv'
with urllib.request.urlopen(url,timeout=20) as response:
    raw=response.read(1000000)
if hashlib.sha256(raw).hexdigest()!='95bdaeef4f273feb03d706a066526c61b9e2aee599b1b79c1b54aafc2279b8be':
    raise ValueError('Review new QWeather list before updating checksum')
rows=[]
for row in list(csv.reader(io.StringIO(raw.decode('utf-8-sig'))))[2:]:
    if len(row)==14 and row[3]=='CN' and row[2] and row[11] and row[12]:
        rows.append([row[7],row[9],row[2],float(row[11]),float(row[12])])
if len(rows)<2500:
    raise ValueError(len(rows))
path=Path.home()/'.openclaw/family/weather-places.json'
tmp=path.with_suffix('.tmp')
tmp.write_text(json.dumps(rows,ensure_ascii=False))
tmp.replace(path)
print(len(rows),'weather locations installed')
