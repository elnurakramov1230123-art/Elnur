#!/bin/sh
# Nightly compressed Postgres dump; keeps BACKUP_KEEP_DAYS days. Copy ./backups off-server
# (e.g. rclone to object storage) — photos are deliberately NOT backed up (short retention).
set -e
f="/backups/nur-$(date +%Y%m%d-%H%M).sql.gz"
pg_dump -h db -U nur nur | gzip > "$f"
find /backups -name 'nur-*.sql.gz' -mtime +"${BACKUP_KEEP_DAYS:-14}" -delete
echo "backup ok: $f"
