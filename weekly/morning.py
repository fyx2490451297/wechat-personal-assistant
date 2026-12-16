"""One Shanghai weather bulletin per member per local morning."""
from datetime import datetime
from pathlib import Path
import sqlite3
import subprocess
import sys

sys.path.insert(0,str(Path(__file__).resolve().parent))
from friday import BASE, MEMBERS, TZ, invoke

DB = Path('/var/lib/home-ai-weather/delivery.db')


def bulletin(day):
    script = """import {weather} from './weather.mjs';
console.log(await weather('上海','上海今天天气'));"""
    text = subprocess.check_output(
        ['node','--input-type=module','-e',script], cwd=BASE, text=True,
        timeout=25, stderr=subprocess.DEVNULL).strip()
    if not text.startswith('上海 · 当地 '+day+' ') or '今天' not in text or '明天' not in text:
        raise ValueError('unexpected weather date')
    return '上海天气早报\n'+text


def deliver(db, day, body, send):
    db.execute('CREATE TABLE IF NOT EXISTS delivery(day TEXT, member TEXT, state TEXT, PRIMARY KEY(day,member))')
    for member in MEMBERS:
        with db:
            first = db.execute("INSERT OR IGNORE INTO delivery VALUES(?,?,'uncertain')",
                               (day,member)).rowcount
        if not first:
            continue
        try:
            state = send('weather',body,member).get('state')
            if state not in ('accepted','submitted','unavailable','rejected'):
                state = 'uncertain'
        except Exception:
            state = 'uncertain'
        with db:
            db.execute('UPDATE delivery SET state=? WHERE day=? AND member=?',(state,day,member))
        print(day,member,state,flush=True)
    return all(row[0] in ('accepted','submitted') for row in
               db.execute('SELECT state FROM delivery WHERE day=?',(day,)))


def main():
    now = datetime.now(TZ)
    day = now.date().isoformat()
    if sys.argv[1:]==['--check']:
        print(bulletin(day))
        for member in MEMBERS:
            status = invoke('check','',member)
            if status.get('state')!='bound':
                raise RuntimeError('account unavailable')
            print(member,'bound','context',bool(status.get('context')))
        return
    if sys.argv[1:]!=['--scheduled']:
        raise ValueError('use --check or --scheduled')
    if now.hour!=7:
        print('Skipped outside 07:00-07:59 Shanghai time')
        return
    body = bulletin(day)
    if datetime.now(TZ).hour!=7:
        return
    with sqlite3.connect(DB) as db:
        if not deliver(db,day,body,invoke):
            sys.exit(2)


if __name__=='__main__':
    try:
        main()
    except Exception as e:
        sys.exit('Weather failed: '+type(e).__name__)
