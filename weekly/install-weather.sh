#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
[[ $EUID = 0 ]]
install -d -m755 /opt/familyhub/weather
install -m644 morning.py friday.py provider.mjs ../inventory/planner.py ../menu/plugin/{weather,public-web}.mjs /opt/familyhub/weather/
install -m644 home-ai-weather.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now home-ai-weather.timer
