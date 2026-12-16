"""Low-overhead Linux samples. Only numeric readings and fixed service keys leave this process."""
import json
import os
from pathlib import Path
import shutil
import sqlite3
import time

LIVE = Path('/run/home-ai-monitor/current.json')
DB = Path('/var/lib/home-ai-monitor/history.db')
MIB = 1024**2
PAGE = os.sysconf('SC_PAGE_SIZE') / MIB
SERVICES = {
    'openclaw-gateway':'OpenClaw 微信网关', 'jenkins':'Jenkins',
    'jenkins-hook-gateway':'Jenkins Webhook', 'vscode':'VS Code 远程开发',
    'postgresql':'PostgreSQL', 'familyhub-recipes':'家庭菜谱',
    'wechat-inventory':'家庭库存', 'home-ai':'本地看板',
    'home-ai-public':'远程看板', 'home-ai-tunnel':'看板隧道',
    'home-ai-monitor':'系统采集器', 'cpolar':'cpolar 主服务',
    'nginx':'Nginx', 'tailscaled':'Tailscale', 'ssh':'SSH',
    'familyhub-import':'家庭数据同步', 'familyhub-backup':'数据库备份',
    'wechat-menu':'菜单同步', 'NetworkManager':'网络管理',
    'systemd-journald':'系统日志', 'lightdm':'桌面登录', 'cron':'定时任务',
}
FIELDS = ('cpu','ram','temp','disk')


def cpu_times():
    with open('/proc/stat') as source:
        # Guest ticks are already included in user/nice.
        ticks = list(map(int, source.readline().split()[1:9]))
    return sum(ticks), ticks[3]+ticks[4]


def temperature():
    for sensor in Path('/sys/class/thermal').glob('thermal_zone*'):
        try:
            if (sensor/'type').read_text().strip() in ('cpu-thermal','cpu_thermal'):
                return round(int((sensor/'temp').read_text())/1000, 1)
        except (ValueError, OSError):
            continue


def service(proc):
    group = (proc/'cgroup').read_text().strip().split('/')
    for part in reversed(group):
        if part.endswith('.service'):
            key = part[:-8].split('@')[0]
            if key in SERVICES:
                return key
    if 'user.slice' in group:
        # Inspect only the executable path; never store command lines or users.
        if b'/.vscode-server/' in (proc/'cmdline').read_bytes().split(b'\0',1)[0]:
            return 'vscode'


def processes():
    result = {}
    for proc in Path('/proc').glob('[0-9]*'):
        try:
            key = service(proc)
            if key:
                fields = (proc/'stat').read_text().rsplit(')',1)[1].split()
                result[(proc.name,fields[19])] = (key,int(fields[11])+int(fields[12]),int(fields[21])*PAGE)
        except (OSError, ValueError, IndexError, UnicodeError):
            continue
    return result


def usage(old, new, total):
    # Match PID and process start tick, so a restarted PID cannot inherit CPU time.
    groups = {}
    for identity,(key,ticks,rss) in new.items():
        row = groups.setdefault(key,[0,0,0])
        if identity in old and old[identity][0]==key:
            row[0] += max(0,ticks-old[identity][1])
        row[1] += rss
        row[2] += 1
    return {k:[round(100*t/total,2),round(m,1),n] for k,(t,m,n) in groups.items()}


def sample(previous, current):
    (before,free),old = previous
    (after,idle),new = current
    total = after-before
    mem = {line.split(':')[0]:int(line.split()[1])/1024
           for line in Path('/proc/meminfo').read_text().splitlines()}
    disk = shutil.disk_usage('/')
    return dict(t=int(time.time()), cpu=round(100*max(0,total-idle+free)/total,2),
                ram=round(mem['MemTotal']-mem['MemAvailable'],1),
                total=round(mem['MemTotal'],1), available=round(mem['MemAvailable'],1),
                swap=round(mem['SwapTotal']-mem['SwapFree'],1), swapTotal=mem['SwapTotal'],
                temp=temperature(), cores=os.cpu_count(),
                disk=round(disk.used/MIB,1), diskFree=round(disk.free/MIB,1),
                diskTotal=round(disk.total/MIB,1),
                uptime=int(float(Path('/proc/uptime').read_text().split()[0])),
                services=usage(old,new,total))


def record(db, data):
    with db:
        db.execute('DELETE FROM samples WHERE t<?',(data['t']-30*86400,))
        db.execute('INSERT OR REPLACE INTO samples VALUES(?,?)',
                   (data['t'],json.dumps(data,separators=(',',':'))))


def main():
    db = sqlite3.connect(DB)
    db.execute('CREATE TABLE IF NOT EXISTS samples(t INTEGER PRIMARY KEY, body TEXT NOT NULL)')
    last = db.execute('SELECT coalesce(max(t),0) FROM samples').fetchone()[0]
    previous = cpu_times(), processes()
    time.sleep(1)
    while True:
        current = cpu_times(), processes()
        data = sample(previous,current)
        previous = current
        tmp = LIVE.with_suffix('.tmp')
        tmp.write_text(json.dumps(data))
        tmp.replace(LIVE)
        if data['t']//60 != last//60:
            record(db,data)
            last = data['t']
        time.sleep(15)


if __name__ == '__main__':
    main()
