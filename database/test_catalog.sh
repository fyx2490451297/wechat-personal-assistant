#!/usr/bin/env bash
set -euo pipefail
[[ $EUID -eq 0 && ( $# -eq 2 || $# -eq 3 ) ]]
cd /opt/familyhub/db
db="familyhub_test_$(openssl rand -hex 6)"
runuser -u postgres -- createdb -T template0 -O hub_owner "$db"
trap 'runuser -u postgres -- dropdb "$db"' EXIT
runuser -u postgres -- psql -Xq -v ON_ERROR_STOP=1 -d "$db" -c "REVOKE ALL ON DATABASE $db FROM PUBLIC; GRANT CONNECT ON DATABASE $db TO hub_app"
runuser -u hub_owner -- env HUB_DB="$db" PYTHONDONTWRITEBYTECODE=1 alembic upgrade head
for pass in 1 2; do
    echo "AFCD import pass $pass"
    if [[ $# -eq 3 ]]; then
        runuser -u hub_owner -- python3 -IB chinese.py "$db" "$3" "$1" "$2"
    else
        runuser -u hub_owner -- python3 -IB catalog.py "$db" "$1" "$2"
    fi
done
runuser -u hub_owner -- psql -Xq -v ON_ERROR_STOP=1 -d "$db" <<'SQL'
UPDATE hub.food_reference SET protein_g=NULL WHERE food_key='F009193';
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM hub.food_for_weight('番茄',100) WHERE protein_g IS NULL)
    THEN RAISE EXCEPTION 'Missing protein must not become zero'; END IF;
END $$;
SQL
if result=$(runuser -u hub_owner -- python3 -IB catalog.py "$db" "$1" "$2" 2>&1); then
    exit 1
fi
[[ $result == *"Data drift: food_reference"* ]]
echo 'NULL preservation and modified-row rejection OK'
