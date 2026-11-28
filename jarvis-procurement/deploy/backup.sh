#!/usr/bin/env bash
# Respaldo diario (añadir a crontab: 15 3 * * * /ruta/jarvis-procurement/deploy/backup.sh)
set -euo pipefail
cd "$(dirname "$0")/.."
source .env
DEST=${BACKUP_DIR:-./backups}; mkdir -p "$DEST"; chmod 700 "$DEST"
TS=$(date -u +%Y%m%dT%H%M%SZ)
docker compose exec -T mysql mysqldump -uroot -p"$DB_ROOT_PASSWORD" --single-transaction --routines --triggers "$DB_NAME" | gzip > "$DEST/db_$TS.sql.gz"
docker run --rm -v jarvis-procurement_storage:/s:ro -v "$(realpath "$DEST")":/b alpine tar czf "/b/storage_$TS.tgz" -C /s .
find "$DEST" -type f -mtime +30 -delete
echo "Respaldo: $DEST/db_$TS.sql.gz"
