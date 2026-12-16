#!/usr/bin/env bash
set -euo pipefail
cd /opt/familyhub/db/sync
runuser -u menusync -- python3 -IB export.py | runuser -u hub_app -- python3 -IB project.py
