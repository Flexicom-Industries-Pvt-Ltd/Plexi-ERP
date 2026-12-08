#!/usr/bin/env bash
set -euo pipefail

# Idempotent Ubuntu 24.04 bootstrap script for Hostinger KVM 2 (2 vCPU, 8 GB RAM).
# Run as root or with sudo: `sudo bash deploy/setup-vps.sh`

APP_DIR="${APP_DIR:-/opt/plexi-erp}"
DEPLOY_USER="${DEPLOY_USER:-${SUDO_USER:-$USER}}"
SWAP_SIZE="${SWAP_SIZE:-6G}"

echo "=== 1. Creating ${SWAP_SIZE} swapfile (if missing) ==="
if ! swapon --show | grep -q "/swapfile"; then
  fallocate -l "${SWAP_SIZE}" /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  if ! grep -q '^/swapfile ' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
fi
sysctl -w vm.swappiness=10 >/dev/null
if ! grep -q '^vm.swappiness=' /etc/sysctl.conf; then
  echo 'vm.swappiness=10' >> /etc/sysctl.conf
fi

echo "=== 2. Installing OS packages, Nginx, Certbot, Fail2ban, PostgreSQL client ==="
apt-get update -y
apt-get install -y ca-certificates curl gnupg ufw fail2ban unattended-upgrades \
  nginx certbot python3-certbot-nginx postgresql-client

echo "=== 3. Installing Docker Engine & Compose v2 (if missing) ==="
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker
if [ -n "${DEPLOY_USER}" ] && id "${DEPLOY_USER}" >/dev/null 2>&1; then
  usermod -aG docker "${DEPLOY_USER}"
fi

echo "=== 4. Configuring UFW firewall (22, 80, 443 only) ==="
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo "=== 5. Enabling Fail2ban & unattended security upgrades ==="
systemctl enable --now fail2ban
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null 2>&1 || true

echo "=== 6. Preparing ${APP_DIR} directories & UID 1001 permissions ==="
mkdir -p "${APP_DIR}/uploads/tape-plant" "${APP_DIR}/uploads/gate-documents" "${APP_DIR}/backups"
if [ -n "${DEPLOY_USER}" ] && id "${DEPLOY_USER}" >/dev/null 2>&1; then
  chown -R "${DEPLOY_USER}:${DEPLOY_USER}" "${APP_DIR}"
fi
chown -R 1001:1001 "${APP_DIR}/uploads"

echo "[OK] Hostinger KVM 2 baseline complete."
echo "Next:"
echo "  1. Re-login if docker group was just added to ${DEPLOY_USER}"
echo "  2. Configure ${APP_DIR}/.env from deploy/env.vps.example"
echo "  3. Copy deploy/nginx.conf -> /etc/nginx/sites-available/plexi-erp & run certbot"
