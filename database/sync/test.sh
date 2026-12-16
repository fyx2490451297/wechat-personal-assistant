#!/usr/bin/env bash
set -euo pipefail
cd /opt/familyhub/db
db="familyhub_test_$(openssl rand -hex 6)"
runuser -u postgres -- createdb -T template0 -O hub_owner "$db"
trap 'runuser -u postgres -- dropdb "$db"' EXIT
runuser -u postgres -- psql -Xq -v ON_ERROR_STOP=1 -d "$db" -c "REVOKE ALL ON DATABASE $db FROM PUBLIC; GRANT CONNECT ON DATABASE $db TO hub_app"
runuser -u hub_owner -- env HUB_DB="$db" PYTHONDONTWRITEBYTECODE=1 alembic upgrade head
runuser -u hub_app -- env HUB_DB="$db" python3 -IB sync/test_projection.py
