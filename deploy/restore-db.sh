#!/usr/bin/env bash
set -euo pipefail

# Restore a PostgreSQL custom-format (.dump) archive into the VPS Postgres container.
# Usage: ./deploy/restore-db.sh /path/to/backup.dump

if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <path-to-dump-file>" >&2
  exit 1
fi

DUMP_FILE="$1"
APP_DIR="${APP_DIR:-/opt/plexi-erp}"
CONTAINER_NAME="${CONTAINER_NAME:-plexi-erp-postgres}"

if [ ! -f "${DUMP_FILE}" ]; then
  echo "[ERROR] File not found: ${DUMP_FILE}" >&2
  exit 1
fi

if [ -f "${APP_DIR}/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "${APP_DIR}/.env"
  set +a
fi

POSTGRES_USER="${POSTGRES_USER:-plexi_user}"
POSTGRES_DB="${POSTGRES_DB:-plexi_erp}"

echo "Restoring ${DUMP_FILE} into ${CONTAINER_NAME} (${POSTGRES_DB})..."
docker exec -i "${CONTAINER_NAME}" pg_restore \
  -U "${POSTGRES_USER}" \
  -d "${POSTGRES_DB}" \
  --clean --if-exists --no-owner --no-privileges < "${DUMP_FILE}"

echo "[OK] Restore complete. Run 'docker compose --profile migrate run --rm migration' next."
