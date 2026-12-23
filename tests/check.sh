#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
shellcheck weekly/*.sh dashboard/*.sh database/*.sh database/sync/*.sh scripts/*.sh tests/*.sh tests/deployment/*.sh
node --check scripts/check-status.cjs
"${PYTHON:-python3}" - <<'PY'
import json
from pathlib import Path
from jsonschema import Draft202012Validator
read = lambda name: json.loads(Path("config", name).read_text())
schema = read("versions.schema.json")
Draft202012Validator.check_schema(schema)
Draft202012Validator(schema).validate(read("versions.json"))
PY
bats tests/deployment
markdownlint-cli2 README.md 'docs/*.md'

node --test menu/context.test.mjs menu/diagnostics.test.mjs menu/dialogue.test.mjs menu/picture.test.mjs menu/actions.test.mjs menu/conversation.test.mjs menu/online.test.mjs menu/web.test.mjs menu/test.mjs family/test.mjs family/meals.test.mjs inventory/route.test.mjs family/import.test.mjs
python3 -B menu/test_sync.py
python3 -B family/test_lifecycle.py
python3 -B inventory/test_stock.py
python3 -B inventory/test_menu_edit.py
python3 -B inventory/test_planner.py
node --check weekly/provider.mjs
python3 -B weekly/test_friday.py
python3 -B weekly/test_morning.py
