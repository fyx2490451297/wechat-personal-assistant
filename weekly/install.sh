#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
[[ $EUID = 0 ]]
install -d -m755 /opt/familyhub/weekly
install -d -m2750 -o wechatbot -g hub_view /var/lib/home-ai-weekly
install -m644 friday.py provider.mjs ../inventory/planner.py /opt/familyhub/weekly/
install -m644 ../inventory/{stock,planner}.py /usr/local/lib/wechat-inventory/
install -m644 ../database/recipes.py /opt/familyhub/db/
install -m644 home-ai-weekly.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl restart familyhub-recipes wechat-inventory
systemctl enable --now home-ai-weekly.timer
