#!/usr/bin/env bash
# Run as root on a trusted local archive. Never restore over the active database.
set -euo pipefail
umask 077
[[ $EUID -eq 0 && $# -eq 1 ]]
cd /var/backups/familyhub
file=$1
[[ $file =~ ^familyhub-[0-9]+T[0-9]+Z\.dump$ && -f $file && -f $file.sha256 ]]
[[ $(sha256sum "$file") == "$(cat "$file.sha256")" ]]
db="familyhub_test_$(openssl rand -hex 6)"
runuser -u postgres -- createdb -T template0 -O hub_owner "$db"
trap 'runuser -u postgres -- dropdb "$db"' EXIT
runuser -u postgres -- psql -Xq -v ON_ERROR_STOP=1 -d "$db" -c "REVOKE ALL ON DATABASE $db FROM PUBLIC; GRANT CONNECT ON DATABASE $db TO hub_app"
runuser -u hub_owner -- pg_restore --exit-on-error --single-transaction -d "$db" < "$file"
cd /opt/familyhub/db
runuser -u hub_owner -- env HUB_DB="$db" PYTHONDONTWRITEBYTECODE=1 alembic upgrade head
runuser -u hub_owner -- psql -Xq -v ON_ERROR_STOP=1 -d "$db" <<'SQL'
SELECT version_num FROM public.alembic_version;
INSERT INTO hub.member(agent) VALUES ('test-'||gen_random_uuid()) RETURNING id AS first \gset
INSERT INTO hub.member(agent) VALUES ('test-'||gen_random_uuid()) RETURNING id AS second \gset
INSERT INTO hub.preference(member_id,description) VALUES (:'first','alpha'),(:'second','beta');
SQL
runuser -u hub_app -- python3 -I -B /opt/familyhub/db/check.py "$db"
if [[ $(runuser -u hub_app -- psql -XAt -d "$db" -c "SELECT count(*) FROM hub.food_page") != 0 ]]; then
    runuser -u hub_app -- python3 -IB test_recipes.py "$db"
    runuser -u hub_app -- python3 -IB test_cooking.py "$db"
fi
echo 'Isolated restore and transaction checks passed.'
