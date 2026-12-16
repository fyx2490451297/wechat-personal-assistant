#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
[[ $EUID = 0 ]]
getent group hub_view >/dev/null
id home_metrics >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin home_metrics
install -m644 metrics.py /opt/familyhub/dashboard/
install -m644 home-ai-monitor.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable home-ai-monitor.service
systemctl restart home-ai-monitor.service
