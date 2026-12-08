# Hostinger KVM 2 VPS Migration & Operations Runbook

Target hardware: **Hostinger KVM 2** (2 vCPU, 8 GB RAM, 100 GB NVMe SSD, Ubuntu 24.04 LTS).

---

## 1. Provision & Harden the VPS (One-Time)

```bash
# 1. Create 6 GB swapfile (prevents OOM under spikes on 8 GB RAM)
sudo fallocate -l 6G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# 2. Firewall: allow ONLY SSH (22), HTTP (80), HTTPS (443)
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw --force enable

# 3. Install Docker, Compose plugin, Nginx, Certbot, Fail2ban
sudo apt-get update && sudo apt-get install -y ca-certificates curl gnupg nginx certbot python3-certbot-nginx fail2ban postgresql-client
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
```

---

## 2. Prepare `/opt/plexi-erp`

```bash
sudo mkdir -p /opt/plexi-erp/uploads/tape-plant /opt/plexi-erp/uploads/gate-documents /opt/plexi-erp/backups
sudo chown -R "$USER":"$USER" /opt/plexi-erp
# App container runs as UID 1001 (`nextjs`) — grant write access to uploads volume
sudo chown -R 1001:1001 /opt/plexi-erp/uploads

cd /opt/plexi-erp
git clone https://github.com/Flexicom-Industries-Pvt-Ltd/Plexi-ERP.git repo
cp repo/docker-compose.yml /opt/plexi-erp/
cp -r repo/deploy /opt/plexi-erp/
cp deploy/env.vps.example /opt/plexi-erp/.env
chmod 600 /opt/plexi-erp/.env
chmod +x /opt/plexi-erp/deploy/*.sh
```

Edit `/opt/plexi-erp/.env` with strong secrets (`openssl rand -base64 32` / `openssl rand -hex 32`).

---

## 3. Configure Nginx + Let's Encrypt TLS

```bash
sudo cp /opt/plexi-erp/deploy/nginx.conf /etc/nginx/sites-available/plexi-erp
# Replace `erp.yourdomain.com` with your domain in /etc/nginx/sites-available/plexi-erp
sudo ln -sf /etc/nginx/sites-available/plexi-erp /etc/nginx/sites-enabled/plexi-erp
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx

# Issue SSL certificate (ensure DNS A record points to VPS IP first)
sudo certbot --nginx -d erp.yourdomain.com
```

---

## 4. Migrate Data From Neon → VPS Postgres

```bash
cd /opt/plexi-erp
# 1. Start PostgreSQL container first
docker compose up -d postgres

# 2. Dump from Neon (use DIRECT non-pooler Neon URL)
pg_dump "$NEON_DIRECT_URL" -Fc -f /opt/plexi-erp/backups/neon_cutover.dump

# 3. Restore into VPS Postgres and run pending Prisma migrations
./deploy/restore-db.sh /opt/plexi-erp/backups/neon_cutover.dump
docker compose --profile migrate run --rm migration

# 4. Boot the application
docker compose up -d app
curl -fsS http://127.0.0.1:3000/api/health/ready
```

---

## 5. Enable Host Crons, Backups & CI/CD

1. Install host cron jobs from `deploy/crontab.example` (`crontab -e`, matching `CRON_SECRET`).
2. Add GitHub Repository Secrets for `.github/workflows/deploy-vps.yml`:
   - `VPS_HOST` (VPS public IP)
   - `VPS_USER` (deploy user)
   - `VPS_SSH_KEY` (private SSH key)
   - `VPS_PORT` (optional, default `22`)
   - `VPS_APP_DIR` (default `/opt/plexi-erp`)
3. Trigger **Deploy to Hostinger VPS** manually from GitHub Actions (`workflow_dispatch`) to verify staging/VPS anytime during UAT. On final cutover day, switch its trigger from `workflow_dispatch` to `push: branches: [main]`.

---

## 6. Recommended Telemetry & Monitoring on KVM 2

- **Container & Host Metrics:** Install **Beszel** or **Netdata** (~50–100 MB RAM) to watch CPU, RAM, Swap, Disk I/O, and Postgres container health.
- **Uptime & SSL Probe:** Point **Uptime Kuma** (or BetterStack) to `https://erp.yourdomain.com/api/health/ready` every 60s.
- **Built-in App Telemetry:** `/dashboard/settings/logs` and `/api/telemetry` remain active with `NEON_STORAGE_QUOTA_MB=50000`.
