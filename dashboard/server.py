"""Read-only household dashboard behind an SSH-forwarded Unix socket."""
import datetime as dt
import subprocess
import sqlite3
import json
from contextlib import closing
import monitor_api
from pathlib import Path
from zoneinfo import ZoneInfo

import psycopg
from psycopg.rows import dict_row
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

ROOT = Path(__file__).resolve().parent
TZ = ZoneInfo('Asia/Shanghai')
app = FastAPI(openapi_url=None, docs_url=None, redoc_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=['127.0.0.1', 'localhost'])


@app.middleware('http')
async def private(request, call_next):
    if request.headers.get('sec-fetch-site') == 'cross-site' and request.url.path.startswith('/api/'):
        return JSONResponse({}, status_code=403)
    response = await call_next(request)
    response.headers.update({
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    })
    return response


def sync_status():
    try:
        out = subprocess.check_output(['systemctl','show','familyhub-import.service',
            '-p','ExecMainExitTimestamp','-p','Result','-p','ActiveState'],
            text=True, timeout=2)
        status = dict(line.split('=',1) for line in out.splitlines())
        if status['ActiveState'] == 'activating':
            return '正在同步'
        if status['Result'] != 'success':
            return '上次同步失败'
        return status['ExecMainExitTimestamp'][4:20] or '尚无同步时间'
    except (OSError, KeyError, subprocess.SubprocessError):
        return '同步时间未知'


@app.get('/api/home')
def home(request: Request):
    if request.headers.get('x-home-ai') != 'dashboard':
        raise HTTPException(403)
    try:
        with psycopg.connect(dbname='familyhub', host='/var/run/postgresql',
                             connect_timeout=3, row_factory=dict_row) as db:
            db.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
            menu = db.execute("""
                SELECT meal_date AS day,slot,title FROM hub.menu_entry m
                JOIN hub.notion_active a ON a.entity='menu_entry' AND a.local_id=m.id
                ORDER BY meal_date,position""").fetchall()
            stock = db.execute("""
                SELECT name,quantity,unit,counted_on,reorder_level FROM hub.ingredient i
                JOIN hub.stock_lot l ON l.ingredient_id=i.id AND lot_key='notion-total'
                JOIN hub.notion_active a ON a.entity='ingredient' AND a.local_id=i.id
                JOIN hub.notion_active b ON b.entity='stock_lot' AND b.local_id=l.id
                ORDER BY quantity IS NULL DESC,quantity=0 DESC,name""").fetchall()
            recipes = db.execute("""
                WITH latest AS (
                  SELECT DISTINCT ON (r.name) r.name,r.family_owned,v.id,v.version,
                         v.servings,v.steps,v.provenance
                  FROM hub.recipe r JOIN hub.recipe_version v ON r.id=v.recipe_id
                  WHERE NOT r.retired AND (r.family_owned OR EXISTS
                    (SELECT FROM hub.notion_active a WHERE a.entity='recipe' AND a.local_id=r.id))
                  ORDER BY r.name,r.family_owned DESC,v.version DESC)
                SELECT name,family_owned,version,servings,steps,
                  coalesce((SELECT jsonb_agg(jsonb_build_array(x.label,x.quantity,x.unit,
                            v.provenance->>x.position::int) ORDER BY x.position)
                    FROM hub.recipe_component x WHERE x.version_id=v.id),'[]'::jsonb) AS items
                FROM latest v ORDER BY family_owned DESC,name""").fetchall()
    except psycopg.Error:
        raise HTTPException(503, detail='数据暂不可用') from None
    return dict(menu=menu,stock=stock,recipes=recipes,sync=sync_status(),
                now=dt.datetime.now(TZ).isoformat(timespec='minutes'))


@app.get('/')
@app.get('/{name}')
def asset(name: str='index.html'):
    if name not in ('index.html','app.js','ui.css','icons.js','monitor.js') and not (
            name.endswith('.webp') and name[:-5].isdigit() and (ROOT/name).is_file()):
        raise HTTPException(404)
    return FileResponse(ROOT/name)


monitor_api.register(app)


@app.get('/api/weeks')
def weeks(request: Request):
    monitor_api.require_header(request)
    root=Path('/var/lib/home-ai-weekly')
    db=root/'weeks.db'
    result=[]
    try:
        if db.exists():
            with closing(sqlite3.connect(db.as_uri()+'?mode=ro',uri=True,timeout=2)) as c:
                result=[json.loads(row[0]) for row in c.execute(
                    'SELECT body FROM plans ORDER BY start DESC LIMIT 12')]
        preview=root/'preview.json'
        if preview.exists():
            plan=json.loads(preview.read_text())
            if not result or plan['start']>result[0]['start']:
                result.insert(0,plan)
    except (sqlite3.Error,OSError,ValueError):
        raise HTTPException(503,detail='周计划不可用') from None
    return result
