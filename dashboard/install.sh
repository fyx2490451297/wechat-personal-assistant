#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
[[ $EUID = 0 && $# = 1 ]]
owner=$(id -un "$1")
python3 -c 'import psycopg,fastapi,uvicorn'
id hub_view >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin hub_view
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d familyhub <<'SQL'
SELECT 'CREATE ROLE hub_view LOGIN' WHERE NOT EXISTS
 (SELECT FROM pg_roles WHERE rolname='hub_view') \gexec
ALTER ROLE hub_view SET default_transaction_read_only=on;
ALTER ROLE hub_view SET statement_timeout='4s';
SET ROLE hub_owner;
GRANT CONNECT ON DATABASE familyhub TO hub_view;
GRANT USAGE ON SCHEMA hub TO hub_view;
GRANT SELECT (local_id,entity) ON hub.notion_active TO hub_view;
GRANT SELECT (id,meal_date,slot,title,position) ON hub.menu_entry TO hub_view;
GRANT SELECT (id,name,unit,reorder_level) ON hub.ingredient TO hub_view;
GRANT SELECT (id,ingredient_id,lot_key,quantity,counted_on) ON hub.stock_lot TO hub_view;
GRANT SELECT (id,name,family_owned,retired) ON hub.recipe TO hub_view;
GRANT SELECT (id,recipe_id,version,servings,steps,provenance) ON hub.recipe_version TO hub_view;
GRANT SELECT (version_id,label,position,quantity,unit) ON hub.recipe_component TO hub_view;
SQL
target=/opt/familyhub/dashboard
install -d -m755 "$target"
bash monitor.sh
install -m644 monitor_api.py monitor.js server.py index.html ui.css app.js icons.js icons-license.txt ./*.webp "$target/"
install -m644 home-ai.service /etc/systemd/system/
cat >/etc/systemd/system/home-ai.socket <<EOF
[Unit]
Description=Private Home AI dashboard
[Socket]
ListenStream=/run/home-ai.sock
SocketUser=$owner
SocketMode=0600
RemoveOnStop=yes
[Install]
WantedBy=sockets.target
EOF
systemctl daemon-reload
systemctl enable --now home-ai.socket
systemctl restart home-ai.service
