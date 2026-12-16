"""Publish only the current HTTPS origin from the dedicated cpolar process."""
import os
from pathlib import Path
import re
import subprocess

directory = Path('/run/home-ai-tunnel')
origin = directory/'origin'
origin.unlink(missing_ok=True)
cfg = Path(os.environ['CREDENTIALS_DIRECTORY'])/'tunnel.yml'
args = ['/usr/local/bin/cpolar','start','-config='+str(cfg),
        '-inspect-addr=127.0.0.1:14042','-log=stdout','-log-level=INFO','homeview']
with subprocess.Popen(args,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,
                      errors='replace') as child:
    for line in child.stdout:
        m = re.search(r'Tunnel established at (https://[a-z0-9.-]+\.cpolar\.top)"',line)
        if m:
            tmp = directory/'new'
            tmp.write_text(m[1])
            tmp.replace(origin)
            print('HTTPS tunnel ready',flush=True)
        elif 'level=error' in line:
            print('Tunnel connection error',flush=True)
    origin.unlink(missing_ok=True)
