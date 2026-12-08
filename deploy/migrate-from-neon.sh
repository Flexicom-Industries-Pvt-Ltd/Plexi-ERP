#!/usr/bin/env bash
set -euo pipefail

# Automated Neon -> VPS PostgreSQL cutover script.
# Usage: NEON_DIRECT_URL="postgresql://..." ./deploy/migrate-from-neon.sh

APP_DIR="${APP_DIR:-/opt/plexi-erp}"
BACKUP_DIR="${APP_DIR}/backups"
POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-plexi-erp-postgres}"

if [ -z "${NEON_DIRECT_URL:-}" ]; then
  echo "[ERROR] NEON_DIRECT_URL environment variable is required (use Neon direct non-pooler URL)." >&2
  exit 1
fi

if [ ! -f "${APP_DIR}/.env" ]; then
  echo "[ERROR] Missing ${APP_DIR}/.env. Create it from deploy/env.vps.example first." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
. "${APP_DIR}/.env"
set +a

POSTGRES_USER="${POSTGRES_USER:-plexi_user}"
POSTGRES_DB="${POSTGRES_DB:-plexi_erp}"

mkdir -p "${BACKUP_DIR}"
DUMP_FILE="${BACKUP_DIR}/neon_cutover_$(date +%Y%m%d_%H%M%S).dump"

echo "=== 1. Starting local PostgreSQL container ==="
cd "${APP_DIR}"
docker compose up -d postgres

echo "Waiting for PostgreSQL readiness..."
until docker exec "${POSTGRES_CONTAINER}" pg_isready -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" >/dev/null 2>&1; do
  sleep 2
done

echo "=== 2. Dumping Neon database ==="
pg_dump "${NEON_DIRECT_URL}" -Fc -f "${DUMP_FILE}"
if [ ! -s "${DUMP_FILE}" ]; then
  echo "[ERROR] Neon dump failed or was empty." >&2
  exit 1
fi
echo "[OK] Dump saved: ${DUMP_FILE} ($(du -h "${DUMP_FILE}" | cut -f1))"

echo "=== 3. Restoring dump into VPS PostgreSQL ==="
"${APP_DIR}/deploy/restore-db.sh" "${DUMP_FILE}"

echo "=== 4. Running Prisma migrations ==="
docker compose --profile migrate run --rm migration

echo "=== 5. Starting Plexi-ERP application & verifying health ==="
docker compose up -d app
for i in $(seq 1 25); do
  if curl -fsS http://127.0.0.1:3000/api/health/ready >/dev/null 2>&1; then
    echo "[OK] /api/health/ready returned 200 OK."
    echo "=== 6. Row count spot check ==="
    docker exec "${POSTGRES_CONTAINER}" psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -c \
      'SELECT (SELECT COUNT(*) FROM "User") AS users, (SELECT COUNT(*) FROM "Role") AS roles, (SELECT COUNT(*) FROM "AttendancePunch") AS punches, (SELECT COUNT(*) FROM "AuditLog") AS audit_logs;'
    exit 0
  fi
  sleep 3
done

echo "[ERROR] App failed health check after restore." >&2
docker compose logs --tail=50 app
exit 1
