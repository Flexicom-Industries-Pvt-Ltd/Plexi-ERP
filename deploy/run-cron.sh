#!/usr/bin/env bash
set -euo pipefail

# Invokes a Plexi-ERP /api/cron/* endpoint using CRON_SECRET from /opt/plexi-erp/.env
# Usage: ./deploy/run-cron.sh <prune-photos|prune-logs|shift-digest|biometric-sync>

if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <cron-route-name>" >&2
  exit 1
fi

ROUTE_NAME="$1"
APP_DIR="${APP_DIR:-/opt/plexi-erp}"

if [ -f "${APP_DIR}/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "${APP_DIR}/.env"
  set +a
fi

if [ -z "${CRON_SECRET:-}" ]; then
  echo "[ERROR] CRON_SECRET is not set in ${APP_DIR}/.env" >&2
  exit 1
fi

curl -fsS -m 60 \
  -H "Authorization: Bearer ${CRON_SECRET}" \
  "http://127.0.0.1:3000/api/cron/${ROUTE_NAME}"
echo ""
