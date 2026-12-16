#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
[[ $EUID = 0 ]]
test -s /etc/home-ai/tunnel.yml
test -f /opt/familyhub/dashboard/server.py
install -m644 public.py tunnel.py login.html app.js /opt/familyhub/dashboard/
install -m644 home-ai-public.socket home-ai-public.service home-ai-tunnel.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now home-ai-public.socket
systemctl restart home-ai-public.service
sleep 2
systemctl is-active home-ai-public.service
systemctl enable --now home-ai-tunnel.service
