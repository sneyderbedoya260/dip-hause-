#!/usr/bin/env bash
# Copia de seguridad: base de datos Postgres (pg_dump, consistente aunque la app esté en uso) + archivos subidos (si se guardan en disco).
# Uso en el servidor, dentro de la carpeta del proyecto:  ./scripts/backup.sh
# Programar a diario (crontab -e):  0 3 * * * cd /opt/dip-house && ./scripts/backup.sh >> backups/backup.log 2>&1
# Restaurar:  docker compose exec -T db pg_restore -U dip -d diphouse --clean --if-exists < backups/db-FECHA.dump
set -euo pipefail
cd "$(dirname "$0")/.."
STAMP=$(date +%Y%m%d-%H%M%S)
mkdir -p backups
set -a; [ -f .env ] && . ./.env; set +a
if docker compose ps --status running --services 2>/dev/null | grep -qx db; then
  # Postgres incluido en docker compose
  docker compose exec -T db pg_dump -U "${POSTGRES_USER:-dip}" -d "${POSTGRES_DB:-diphouse}" -Fc > "backups/db-$STAMP.dump"
else
  # Postgres externo (Neon, Render, Supabase…): usa la conexión directa, no la del pooler
  URL="${DATABASE_URL_UNPOOLED:-${DATABASE_URL:?Falta DATABASE_URL en .env}}"
  docker run --rm -e PGURL="$URL" postgres:17-alpine sh -c 'pg_dump "$PGURL" -Fc' > "backups/db-$STAMP.dump"
fi
echo "db ok ($(du -h "backups/db-$STAMP.dump" | cut -f1))"
if [ "${STORAGE_DRIVER:-local}" = "local" ] && [ -z "${S3_PRIVATE_BUCKET:-}" ]; then
  docker compose exec -T app tar -czf - -C /data uploads evidence > "backups/uploads-$STAMP.tar.gz"
fi
find backups -name 'db-*.dump' -mtime +14 -delete
find backups -name 'uploads-*.tar.gz' -mtime +14 -delete
echo "Backup $STAMP listo"
