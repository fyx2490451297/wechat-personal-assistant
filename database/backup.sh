#!/usr/bin/env bash
set -euo pipefail
umask 077
cd /var/backups/familyhub
exec 9>.lock
flock -n 9
name="familyhub-$(date -u +%Y%m%dT%H%M%S%NZ).dump"
temp=$(mktemp .backup.XXXXXXXX)
trap 'rm -f -- "$temp"' EXIT
pg_dump --format=custom --compress=3 --lock-wait-timeout=15s --file="$temp" familyhub
pg_restore --exit-on-error --file=/dev/null "$temp"
mv -- "$temp" "$name"
sha256sum "$name" > "$name.sha256"
sha256sum --check "$name.sha256"
# Keep at least the current and previous verified archive, even after extended downtime.
mapfile -t archives < <(find . -maxdepth 1 -type f -name 'familyhub-*.dump' -printf '%f\n' | sort -r)
for archive in "${archives[@]:2}"; do
    if [[ -n $(find "$archive" -mtime +13 -print) ]]; then
        rm -f -- "$archive" "$archive.sha256"
    fi
done
