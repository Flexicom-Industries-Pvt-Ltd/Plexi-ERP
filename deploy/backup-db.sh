#!/usr/bin/env bash
set -euo pipefail

# Nightly PostgreSQL backup script for Plexi-ERP on Hostinger KVM 2
APP_DIR="${APP_DIR:-/opt/plexi-erp}"
BACKUP_DIR="${BACKUP_DIR:-/opt/plexi-erp/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
CONTAINER_NAME="${CONTAINER_NAME:-plexi-erp-postgres}"

if [ -f "${APP_DIR}/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "${APP_DIR}/.env"
  set +a
fi

POSTGRES_USER="${POSTGRES_USER:-plexi_user}"
POSTGRES_DB="${POSTGRES_DB:-plexi_erp}"

mkdir -p "${BACKUP_DIR}"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
TMP_FILE="${BACKUP_DIR}/${POSTGRES_DB}_${TIMESTAMP}.dump.tmp"
FINAL_FILE="${BACKUP_DIR}/${POSTGRES_DB}_${TIMESTAMP}.dump"

docker exec "${CONTAINER_NAME}" pg_dump -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -Fc > "${TMP_FILE}"

if [ ! -s "${TMP_FILE}" ]; then
  rm -f "${TMP_FILE}"
  echo "[ERROR] Backup file was empty — aborting." >&2
  exit 1
fi

mv "${TMP_FILE}" "${FINAL_FILE}"
echo "[OK] Created backup: ${FINAL_FILE} ($(du -h "${FINAL_FILE}" | cut -f1))"

# Rotate local backups older than RETENTION_DAYS
find "${BACKUP_DIR}" -type f -name "*.dump" -mtime "+${RETENTION_DAYS}" -delete

# Optional offsite sync (configure rclone remote `offsite:` if desired)
if command -v rclone >/dev/null 2>&1 && rclone listremotes 2>/dev/null | grep -q "^offsite:"; then
  rclone copy "${FINAL_FILE}" "offsite:plexi-erp-backups/" --quiet
  echo "[OK] Synced backup to offsite remote."
fi
