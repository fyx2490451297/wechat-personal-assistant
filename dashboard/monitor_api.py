"""Shared read endpoints for both dashboard entry points."""
import json
import sqlite3
import time
from contextlib import closing

from fastapi import HTTPException, Request
from metrics import DB, LIVE, SERVICES, FIELDS

WINDOWS = {'1h':(3600,60),'24h':(86400,300),'7d':(604800,1800),'30d':(2592000,7200)}


def require_header(request):
    if request.headers.get('x-home-ai') != 'dashboard':
        raise HTTPException(403)


def current(request: Request):
    require_header(request)
    try:
        result = json.loads(LIVE.read_text())
        return dict(sample=result,labels=SERVICES,age=max(0,int(time.time())-result['t']))
    except (OSError,ValueError,KeyError):
        raise HTTPException(503,detail='未收到采样') from None


def series(db, now, window, metric, service):
    if window not in WINDOWS or metric not in FIELDS:
        raise HTTPException(400)
    path = '$.'+metric
    if service:
        if service not in SERVICES or metric not in ('cpu','ram'):
            raise HTTPException(400)
        path = '$.services."'+service+'"['+str(int(metric=='ram'))+']'
    duration,step = WINDOWS[window]
    rows = db.execute("""
        WITH readings AS MATERIALIZED (
            SELECT t,json_extract(body,?) AS value FROM samples WHERE t BETWEEN ? AND ?)
        SELECT max(t),round(avg(value),2),max(value),min(value),count(value)
        FROM readings GROUP BY t/? ORDER BY max(t)
    """,(path,now-duration,now,step)).fetchall()
    return dict(points=rows,step=step)


def history(request: Request, window: str='1h', metric: str='cpu', service: str=''):
    require_header(request)
    try:
        with closing(sqlite3.connect(DB.as_uri()+'?mode=ro',uri=True,timeout=2)) as db:
            return series(db,int(time.time()),window,metric,service)
    except sqlite3.Error:
        raise HTTPException(503,detail='趋势暂不可用') from None


def register(app):
    app.add_api_route('/api/metrics',current,methods=['GET'])
    app.add_api_route('/api/history',history,methods=['GET'])
