# Hostinger KVM 2 VPS Migration & Operations Runbook

Target hardware: **Hostinger KVM 2** (2 vCPU, 8 GB RAM, 100 GB NVMe SSD, Ubuntu 24.04 LTS).

---

## 1. Provision & Harden the VPS (One-Time)

Clone the repository or run `deploy/setup-vps.sh` on Ubuntu 24.04:

```bash
sudo mkdir -p /opt/plexi-erp
sudo chown -R "$USER":"$USER" /opt/plexi-erp
cd /opt/plexi-erp
git clone https://github.com/Flexicom-Industries-Pvt-Ltd/Plexi-ERP.git repo

sudo bash /opt/plexi-erp/repo/deploy/setup-vps.sh
```

`setup-vps.sh` idempotently sets up:
- **6 GB swapfile** (`vm.swappiness=10`)
- **UFW firewall** allowing only `22`, `80`, `443`
- **Fail2ban** + unattended OS security updates
- **Docker Engine + Compose v2**, **Nginx**, **Certbot**, **`postgresql-client`**
- `/opt/plexi-erp/{uploads,backups}` with `chown 1001:1001` on `uploads`

---

## 2. Copy Compose, Deploy Scripts & `.env`

```bash
cd /opt/plexi-erp
cp repo/docker-compose.yml /opt/plexi-erp/
cp -r repo/deploy /opt/plexi-erp/
cp deploy/env.vps.example /opt/plexi-erp/.env
chmod 600 /opt/plexi-erp/.env
chmod +x /opt/plexi-erp/deploy/*.sh
```

Edit `/opt/plexi-erp/.env` with strong secrets (`openssl rand -base64 32` for `AUTH_SECRET`, `openssl rand -hex 32` for `CRON_SECRET`).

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

## 4. Migrate Data From Neon → VPS Postgres (1 Command)

```bash
cd /opt/plexi-erp
NEON_DIRECT_URL="postgresql://user:pass@ep-xxx.aws.neon.tech/neondb?sslmode=require" \
  ./deploy/migrate-from-neon.sh
```

This starts `postgres`, runs `pg_dump -Fc` from Neon, restores into VPS Postgres, executes `prisma migrate deploy`, boots `app`, checks `/api/health/ready`, and prints row counts.

---

## 5. Enable Host Crons, Backups & CI/CD

1. Install host cron jobs from `deploy/crontab.example` (`crontab -e`). `deploy/run-cron.sh` reads `CRON_SECRET` automatically from `/opt/plexi-erp/.env`.
2. Add GitHub Repository Secrets for `.github/workflows/deploy-vps.yml`:
   - `VPS_HOST` (VPS public IP)
   - `VPS_USER` (deploy user)
   - `VPS_SSH_KEY` (private SSH key)
   - `VPS_PORT` (optional, default `22`)
   - `VPS_APP_DIR` (default `/opt/plexi-erp`)
3. Trigger **Deploy to Hostinger VPS** manually from GitHub Actions (`workflow_dispatch`) during UAT. On final cutover day, switch its trigger from `workflow_dispatch` to `push: branches: [main]`.
4. To roll back to any prior 7-char commit tag:
   ```bash
   /opt/plexi-erp/deploy/rollback.sh <git-sha-tag>
   ```

---

## 6. Telemetry, Uptime & Container Monitoring (~120 MB RAM)

Start the optional monitoring stack (`Beszel` + `Uptime Kuma`), bound strictly to `127.0.0.1`:

```bash
cd /opt/plexi-erp/deploy
docker compose -f docker-compose.monitoring.yml up -d
```

Access both dashboards securely via SSH tunnel (no public ports exposed):
```bash
ssh -L 8090:127.0.0.1:8090 -L 3001:127.0.0.1:3001 user@your-vps-ip
```
- **Beszel** (`http://127.0.0.1:8090`): Host CPU, RAM, Swap, Disk I/O, Docker container & Postgres resource alerts.
- **Uptime Kuma** (`http://127.0.0.1:3001`): External/internal `/api/health/ready` pings + SSL certificate expiry alerts.
- **Built-in App Telemetry**: `/dashboard/settings/logs` and `/api/telemetry` remain active (`NEON_STORAGE_QUOTA_MB=50000`).
