#!/usr/bin/env bash
# Publish reviewed files only. Roles and the local database must already exist.
set -euo pipefail
cd "$(dirname "$0")"
test "$EUID" = 0
target=/opt/familyhub/db
test "$(runuser -u hub_owner -- psql -XAt -d familyhub -c "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()")" = hub_owner
install -d -m 755 "$target/versions"
install -d -m 700 -o hub_owner -g hub_owner /var/backups/familyhub
install -m 644 alembic.ini env.py recipes.py test_recipes.py catalog.py names.txt chinese.py chinese.txt test_catalog.sh check.py backup.sh verify.sh script.py.mako "$target/"
install -m 644 ../inventory/planner.py ../inventory/stock.py ../inventory/test_stock.py ../inventory/test_cooking.py "$target/"
install -m 644 versions/*.py "$target/versions/"
install -d -m 755 "$target/sync"
install -m 644 sync/*.py sync/*.sh "$target/sync/"
install -m 644 sync/familyhub-import.* /etc/systemd/system/
install -m 644 familyhub-recipes.service familyhub-backup.service familyhub-backup.timer /etc/systemd/system/
cd "$target"
systemctl daemon-reload
systemctl start familyhub-backup.service
runuser -u hub_owner -- env PYTHONDONTWRITEBYTECODE=1 alembic upgrade head
runuser -u hub_owner -- env PYTHONDONTWRITEBYTECODE=1 alembic current
systemctl enable --now familyhub-backup.timer
systemctl start familyhub-backup.service
