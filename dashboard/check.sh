#!/bin/bash
# Deployment smoke test. Never print household contents.
set -euo pipefail
request() {
    curl --unix-socket /run/home-ai.sock --max-time 10 -sS "$@"
}
for endpoint in metrics history weeks; do
    [[ $(request -o /dev/null -w '%{http_code}' "http://localhost/api/$endpoint") = 403 ]]
    request -f -H 'X-Home-AI: dashboard' -o /dev/null "http://localhost/api/$endpoint"
done
for path in / /ui.css /app.js /icons.js /monitor.js; do
    request -f -o /dev/null "http://localhost$path"
done
[[ $(request -o /dev/null -w '%{http_code}' http://localhost/api/home) = 403 ]]
[[ $(request -o /dev/null -w '%{http_code}' http://localhost/server.py) = 404 ]]
[[ $(request -o /dev/null -w '%{http_code}' http://invalid.example/) = 400 ]]
[[ $(request -o /dev/null -w '%{http_code}' -X POST http://localhost/api/home) = 405 ]]
request -f -H 'X-Home-AI: dashboard' http://localhost/api/home | python3 -c '
import json,sys
d=json.load(sys.stdin)
assert set(d)=={"menu","stock","recipes","sync","now"}
for name,fields in [
    ("menu","day slot title"),("stock","name quantity unit counted_on reorder_level"),
    ("recipes","name family_owned version servings steps items")]:
    assert all(set(row)==set(fields.split()) for row in d[name])
print("Dashboard assets, read-only routes and shared fields OK")
'
