# Serene-XCore — Production Deployment & Operations Runbook

**Arsitektur:** Single-host Linux VPS + Docker Compose (`caddy:2-alpine` → `xcore-server` → `postgres:16-alpine`)  
**Konfigurasi:** `deploy/docker-compose.prod.yml`, `deploy/Caddyfile`, `.env.production.example`  
**Catatan:** Monitoring operasional internal menggunakan **Admin Portal** bawaan Serene-XCore (`/admin/overview`, `/admin/storage`, `/admin/system-health`, `/admin/audit-logs`).

---

## 1. Persiapan Lingkungan & Secret (Di Luar Git)

```bash
sudo mkdir -p /etc/serene-xcore
sudo cp .env.production.example /etc/serene-xcore/prod.env
sudo chmod 600 /etc/serene-xcore/prod.env
# Edit /etc/serene-xcore/prod.env: isi POSTGRES_PASSWORD, DATABASE_URL,
# JWT_SECRET (>= 32 karakter acak), ALLOWED_ORIGINS (https://...), dan XCORE_DOMAIN.
```

Generate secret acak aman:
```bash
openssl rand -base64 48
```

---

## 2. Validasi Konfigurasi & Build Stack

```bash
export XCORE_ENV_FILE=/etc/serene-xcore/prod.env
export XCORE_DOMAIN=xcore.example.edu
export ACME_EMAIL=ops@example.edu

docker compose -f deploy/docker-compose.prod.yml config
docker compose -f deploy/docker-compose.prod.yml build
```

---

## 3. Startup & Verifikasi Kesehatan

```bash
docker compose -f deploy/docker-compose.prod.yml up -d
docker compose -f deploy/docker-compose.prod.yml ps

# Verifikasi kesiapan internal (harus HTTP 200 & status=ready)
docker compose -f deploy/docker-compose.prod.yml exec xcore curl -fsS http://127.0.0.1:8080/api/v1/health/ready

# Verifikasi eksternal via HTTPS
curl -fsSI https://${XCORE_DOMAIN}/api/v1/health/ready
```

---

## 4. Backup, Upgrade, Migrasi & Rollback

### Backup Sebelum Upgrade (Wajib)
```bash
mkdir -p /var/backups/serene-xcore
docker compose -f deploy/docker-compose.prod.yml exec -T postgres \
  pg_dump -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" --format=custom --compress=6 \
  > /var/backups/serene-xcore/db_$(date +%Y%m%d_%H%M%S).dump
```

### Upgrade Terkendali
```bash
git pull --ff-only origin main
docker compose -f deploy/docker-compose.prod.yml build xcore
docker compose -f deploy/docker-compose.prod.yml up -d xcore
docker compose -f deploy/docker-compose.prod.yml exec xcore curl -fsS http://127.0.0.1:8080/api/v1/health/ready
```

### Rollback Aman
1. Checkout commit terverifikasi sebelumnya (`git checkout <sha_sebelumnya>`).
2. Rebuild dan nyalakan ulang container `xcore`.
3. Jika migrasi schema perlu dikembalikan, **jangan** jalankan skrip destruktif; restore dump `pg_restore` ke database bersih sesuai `docs/production/storage/09-recovery-and-backup.md`.

---

## 5. Graceful Shutdown & Inspeksi Log

```bash
# Shutdown bersih (memberi 30 detik drain untuk request & webhook worker)
docker compose -f deploy/docker-compose.prod.yml stop

# Inspeksi log tanpa mengekspos secret
docker compose -f deploy/docker-compose.prod.yml logs --tail=100 xcore
docker compose -f deploy/docker-compose.prod.yml logs --tail=100 caddy
```
