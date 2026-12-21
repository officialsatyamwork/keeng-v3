# Keeng — run on the server

| URL | Role |
|---|---|
| https://manage.keeng.app/ | Salon desk (login, dashboard, invites) |
| https://salon-name.manage.keeng.app/catalogue | Customer catalogue |

Both must hit **this Docker stack** (nginx + API + Postgres). Apex `keeng.app` stays the marketing site.

## 1. Point manage.keeng.app at the server

1. DNS `A` record: `manage.keeng.app` → the server IP
2. DNS wildcard for salon catalogues: `*.manage.keeng.app` → the same server IP. Without this, hosts such as `kingsman.manage.keeng.app` return `NXDOMAIN`.
3. Issue a TLS certificate that includes **both** `manage.keeng.app` and `*.manage.keeng.app`. The current Let's Encrypt cert for `manage.keeng.app` alone will not cover salon subdomains.
4. Put TLS in front (Caddy / Cloudflare / nginx) proxying to `127.0.0.1:8080`
5. If the TLS proxy is nginx, set `client_max_body_size 5m;`. Ubuntu nginx defaults to `1m`, which rejects salon logo uploads on `/api/v1/auth/accept-invite` with **413 Request Entity Too Large**. A sample host config is in `deploy/nginx-https.conf`.
6. Keep the Docker volume `uploads` mounted at `/app/uploads`. Salon logos are files on disk; rebuilding the API container without that volume makes `/api/v1/uploads/salons/...` return 404.

## 2. Deploy

```bash
cd /path/to/keeng_pre_prod_final
cp .env.example .env
# set SMTP_*, PLATFORM_ADMIN_*, secrets

docker compose up -d --build
docker compose exec api python -m app.scripts.bootstrap_platform   # first time only
```

## 3. Host settings

```env
CORS_ORIGINS=https://manage.keeng.app
FRONTEND_URL=https://manage.keeng.app
PUBLIC_URL=https://manage.keeng.app
REFRESH_COOKIE_SECURE=true
REFRESH_COOKIE_SAMESITE=lax
# Leave blank for a host-only cookie on manage.keeng.app.
REFRESH_COOKIE_DOMAIN=
```

- **CORS** allows the desk origin and salon catalogue subdomains.
- Invite / email links use `https://manage.keeng.app`.
- Customer catalogue links stay on `https://salon-name.manage.keeng.app/catalogue`.
- Leave `REFRESH_COOKIE_DOMAIN` empty unless every desk host shares one parent domain. A mismatched domain makes `/api/v1/auth/refresh` return 401.

## 4. Smoke check

```bash
curl -s http://127.0.0.1:8080/health
curl -s http://127.0.0.1:8080/ready
curl -sI https://manage.keeng.app/dashboard | head
```

Open:

- https://manage.keeng.app/login
- https://manage.keeng.app/dashboard
