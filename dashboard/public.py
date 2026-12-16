"""HTTPS-only family entry point. Issuance is never an HTTP endpoint."""
import asyncio
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path
import re
import secrets
import socket
import time
import monitor_api

from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, PlainTextResponse, RedirectResponse
import server

COOKIE = '__Host-home'
MEMBERS = {'main', 'family-01'}
codes = {}
sessions = {}
attempts = deque()
login = Path(__file__).with_name('login.html').read_text()


def origin():
    try:
        value = Path('/run/home-ai-tunnel/origin').read_text().strip()
        if re.fullmatch(r'https://[a-z0-9.-]+\.cpolar\.top', value):
            return value
    except OSError:
        pass
    return None


def issue(actor, url, now):
    if actor not in MEMBERS or not url:
        return '家庭看板暂不可用。'
    code = str(secrets.randbelow(9_000_000_000)+1_000_000_000)
    codes[actor] = (url, code, now+300)
    return f'家庭看板\n{url}\n一次性登录码：{code}\n5 分钟内有效，请勿转发。发「退出家庭看板」可让你的所有设备退出。'


def revoke(actor):
    codes.pop(actor, None)
    for key, value in list(sessions.items()):
        if value[0] == actor:
            del sessions[key]


def redeem(code, url, now):
    for actor,(site,expected,expires) in list(codes.items()):
        if url == site and expires > now and secrets.compare_digest(expected, code):
            del codes[actor]
            token = secrets.token_urlsafe(32)
            sessions[token] = (actor, url, now+43200)
            return token


async def adapter(reader, writer):
    try:
        cmd = (await asyncio.wait_for(reader.readline(), 2)).decode().strip()
        action, actor = cmd.split()
        if actor not in MEMBERS:
            return
        if action == 'logout':
            revoke(actor)
            answer = '你的家庭看板登录码与所有设备会话已失效。'
        elif action == 'login':
            answer = issue(actor, origin(), time.monotonic())
        else:
            return
        writer.write(answer.encode())
        await writer.drain()
    except (ValueError, OSError, TimeoutError):
        pass
    finally:
        writer.close()


@asynccontextmanager
async def lifespan(_):
    listener = await asyncio.start_unix_server(adapter,sock=socket.socket(fileno=3),limit=100)
    async with listener:
        yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware('http')
async def guard(request: Request, call_next):
    url = origin()
    now = time.monotonic()
    token = request.cookies.get(COOKIE,'')
    for key,(_,site,expires) in list(sessions.items()):
        if now >= expires or site != url:
            del sessions[key]
    if not url or 'https://'+request.headers.get('host','') != url:
        return PlainTextResponse('Unavailable',status_code=403)
    if request.method == 'POST':
        if request.headers.get('origin') != url:
            return PlainTextResponse('Forbidden',status_code=403)
        if request.url.path == '/logout':
            sessions.pop(token,None)
            response = RedirectResponse('/',303)
            response.delete_cookie(COOKIE,secure=True,httponly=True,samesite='lax')
        elif request.url.path == '/login':
            response = await signin(request, url, now)
        else:
            return PlainTextResponse('Forbidden',status_code=403)
    elif request.method != 'GET':
        return PlainTextResponse('Forbidden',status_code=403)
    elif token in sessions:
        response = await call_next(request)
    elif request.url.path == '/':
        response = HTMLResponse(login.replace('<!--error-->',''))
    else:
        response = PlainTextResponse('Unauthorized',status_code=401)
    response.headers.update({'Cache-Control':'no-store',# Browser form POSTs send Origin: null under no-referrer.
        # Preserve it for this site only, including the logout form.
        'Referrer-Policy':'same-origin',
        'X-Content-Type-Options':'nosniff','Strict-Transport-Security':'max-age=86400',
        'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"})
    return response


async def signin(request, url, now):
    while attempts and attempts[0] <= now-60:
        attempts.popleft()
    if len(attempts) >= 20:
        return HTMLResponse(login.replace('<!--error-->','尝试过多，请稍后再试。'),429)
    attempts.append(now)
    if request.headers.get('content-length') != '15':
        return HTMLResponse(login.replace('<!--error-->','请输入十位数字。'),400)
    body = await asyncio.wait_for(request.body(),5)
    match = re.fullmatch(rb'code=([0-9]{10})',body)
    token = match and redeem(match[1].decode(),url,time.monotonic())
    if not token:
        return HTMLResponse(login.replace('<!--error-->','登录码无效或已过期，请重新获取。'),401)
    response = RedirectResponse('/',303)
    response.set_cookie(COOKIE,token,secure=True,httponly=True,samesite='lax',max_age=43200)
    return response


app.add_api_route('/api/weeks',server.weeks,methods=['GET'])
app.add_api_route('/api/home',server.home,methods=['GET'])
app.add_api_route('/',lambda: server.asset(),methods=['GET'])
app.add_api_route('/{name}',server.asset,methods=['GET'])


monitor_api.register(app)
