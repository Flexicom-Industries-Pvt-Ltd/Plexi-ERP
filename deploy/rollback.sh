#!/usr/bin/env bash
set -euo pipefail

# Instant 1-command rollback to a prior GHCR SHA tag on Hostinger KVM 2.
# Usage: ./deploy/rollback.sh <7-char-git-sha-tag>

if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <image-tag>" >&2
  exit 1
fi

TARGET_TAG="$1"
APP_DIR="${APP_DIR:-/opt/plexi-erp}"
cd "${APP_DIR}"

if [ -f ".env" ]; then
  set -a
  # shellcheck disable=SC1091
  . ".env"
  set +a
fi

BASE_IMAGE="${PLEXI_IMAGE:-ghcr.io/flexicom-industries-pvt-ltd/plexi-erp:latest}"
IMAGE_REPO="${BASE_IMAGE%:*}"
ROLLBACK_IMAGE="${IMAGE_REPO}:${TARGET_TAG}"

echo "Rolling back plexi-erp-app to ${ROLLBACK_IMAGE}..."
PLEXI_IMAGE="${ROLLBACK_IMAGE}" docker compose pull app
PLEXI_IMAGE="${ROLLBACK_IMAGE}" docker compose up -d app

for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:3000/api/health/ready >/dev/null 2>&1; then
    echo "[OK] Rollback healthy on ${ROLLBACK_IMAGE}"
    exit 0
  fi
  sleep 3
done

echo "[ERROR] Rollback health check failed." >&2
docker compose logs --tail=40 app
exit 1
