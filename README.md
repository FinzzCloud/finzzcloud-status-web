# FinzzCloud Status

Monitoring Server

## 1. Agent (di VPS, Node >= 18.15)

```bash
mkdir -p /opt/finzz-agent && cp agent/agent.js /opt/finzz-agent/agent.mjs
echo "AGENT_TOKEN=$(openssl rand -hex 32)" > /etc/finzz-agent.env && chmod 600 /etc/finzz-agent.env
```

`/etc/systemd/system/finzz-agent.service` (sesuaikan path node: `which node`)

```ini
[Service]
ExecStart=/usr/bin/node /opt/finzz-agent/agent.mjs
EnvironmentFile=/etc/finzz-agent.env
DynamicUser=yes
Restart=always
[Install]
WantedBy=multi-user.target
```

```bash
systemctl daemon-reload && systemctl enable --now finzz-agent
```

DNS: A record `agent` → `163.52.135.18`.

Nginx (lalu `certbot --nginx -d agent.finzzcloud.my.id`):

```nginx
server {
  listen 80;
  server_name agent.finzzcloud.my.id;
  location = /metrics {
    proxy_pass http://127.0.0.1:9911;
  }
  location / {
    return 404;
  }
}
```

## 2. D1 dan Collector

```bash
npm install
npx wrangler login
npx wrangler d1 create finzz-status
```

Salin `database_id` ke KEDUA `wrangler.toml`.

```bash
npx wrangler d1 execute finzz-status --remote --file=schema.sql
cd collector
npx wrangler deploy
npx wrangler secret put AGENT_TOKEN
```

## 3. Cloudflare Pages

Hubungkan repo GitHub.

- Build: `npm run build`
- Output: `dist`
- Branch: `main`
- Root: kosong

Settings → Variables and Secrets: tambah secret `AGENT_TOKEN`, lalu deploy ulang.

Custom domains: tambah `status.finzzcloud.my.id`.

## Variabel

- `AGENT_URL` (`wrangler.toml`)
- `AGENT_TOKEN` (secret di Worker dan Pages)
- Binding D1: `DB`
- Daftar layanan: `SERVICES` di `collector/worker.js`

## Maintenance (D1 Console, waktu UTC)

```sql
INSERT INTO maintenance(title,description,services,starts_at,ends_at)
VALUES('Upgrade server','Panel restart','Panel',unixepoch('2027-01-05 17:00'),unixepoch('2027-01-05 18:00'));
```

## Lokal

`npm run dev` hanya UI.

Dengan API:

```bash
npm run build && npx wrangler pages dev
```

Isi `.dev.vars` untuk konfigurasi lokal.
