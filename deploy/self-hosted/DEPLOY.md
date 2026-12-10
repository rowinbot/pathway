# Pathway Self-Hosted Deployment (systemd + Caddy)

## Architecture Summary

- **Frontend (`apps/web`)**: Astro 7 SSR (Node middleware behind Express + Helmet), listening on `127.0.0.1:4100`, served publicly at `https://pathway.rowinbot.com`.
- **Backend (`apps/server`)**: Express 5 + Socket.IO 4.8 + Helmet + Rate Limiting, listening on `127.0.0.1:4101`, served publicly at `https://pathway-api.rowinbot.com`.
- **Persistence / State**: Pathway is 100% in-memory (ephemeral player sessions, parties, and matches). There is **no database**, **no Redis**, and **no persistent volume** to dump or restore.
- **Secrets Required**: None. Only public host/port/origin environment variables are needed.

## Provisioning

### 1. Verify Prerequisites & Free Ports

- Node.js `>= 22.23.4` (recommended: Node 24 LTS) and `pnpm@9.1.4` (`corepack enable`).
- Verify ports `4100` and `4101` are unused (`ss -tlnp | grep -E ':4100|:4101'`). Adjust `server.env`, `web.env`, and `Caddyfile.pathway` if either port is in use.

### 2. Create Service User & Install Application

```bash
sudo useradd --system --create-home --home-dir /opt/pathway --shell /usr/sbin/nologin pathway || true
sudo install -d -o pathway -g pathway -m 0750 /opt/pathway
sudo install -d -o root -g pathway -m 0750 /etc/pathway
```

Clone/sync the repository into `/opt/pathway`, then build as `pathway` with the production public URLs (Astro inlines `PUBLIC_SERVER_*` at build time):

```bash
sudo -u pathway -H bash -lc '
  cd /opt/pathway
  export PUBLIC_SERVER_API_URL="https://pathway-api.rowinbot.com"
  export PUBLIC_SERVER_SOCKET_URL="wss://pathway-api.rowinbot.com"
  pnpm install --frozen-lockfile
  pnpm build
  pnpm test
'
```

### 3. Install Environment Files & Systemd Units

```bash
sudo install -o root -g pathway -m 0640 /opt/pathway/deploy/self-hosted/server.env.example /etc/pathway/server.env
sudo install -o root -g pathway -m 0640 /opt/pathway/deploy/self-hosted/web.env.example /etc/pathway/web.env

sudo install -o root -g root -m 0644 /opt/pathway/deploy/self-hosted/pathway-server.service /etc/systemd/system/pathway-server.service
sudo install -o root -g root -m 0644 /opt/pathway/deploy/self-hosted/pathway-web.service /etc/systemd/system/pathway-web.service

sudo systemctl daemon-reload
sudo systemctl enable --now pathway-server.service pathway-web.service
sudo systemctl status pathway-server.service pathway-web.service
```

Verify locally before configuring Caddy:

```bash
curl -sf http://127.0.0.1:4101/healthz
curl -sf http://127.0.0.1:4100/healthz
curl -sI http://127.0.0.1:4100/ | grep -iE 'content-security-policy|x-content-type-options|x-powered-by'
```

### 4. Configure Caddy Virtual Hosts

```bash
sudo install -o root -g root -m 0644 /opt/pathway/deploy/self-hosted/Caddyfile.pathway /etc/caddy/sites/pathway.caddy
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

If a CDN or proxy sits in front of Caddy, configure Caddy so `{client_ip}` is the real visitor IP, otherwise rate limits key on the proxy's IP.

(Confirm the main Caddyfile imports `/etc/caddy/sites/*.caddy` before validating.)

## DNS

1. Update DNS `A` (and `AAAA` if configured) records for both:
   - `pathway.rowinbot.com` -> the new host's public IP
   - `pathway-api.rowinbot.com` -> the new host's public IP
   (Remove stale `CNAME` records for those hostnames, including any `_acme-challenge` delegation CNAMEs if you issue certificates with a DNS challenge.)
2. Watch Caddy acquire/serve TLS certificates for both domains:
   ```bash
   sudo journalctl -u caddy -f --since "5 minutes ago"
   ```

## Verification

```bash
# 1. TLS + health checks
curl -fsS https://pathway-api.rowinbot.com/healthz
curl -fsS https://pathway.rowinbot.com/healthz

# 2. Verify security headers & absence of X-Powered-By / Server
curl -sI https://pathway.rowinbot.com/
curl -sI https://pathway-api.rowinbot.com/healthz

# 3. Verify admin.socket.io CORS is rejected
curl -sI -H "Origin: https://admin.socket.io" https://pathway-api.rowinbot.com/healthz | grep -i access-control || echo "CORS blocked as expected"

# 4. Verify allowed origin CORS succeeds without credentials
curl -sI -H "Origin: https://pathway.rowinbot.com" https://pathway-api.rowinbot.com/healthz | grep -i access-control

# 5. Manual browser E2E test:
#    - Open https://pathway.rowinbot.com/game in two browser sessions (normal + incognito)
#    - Create a party, join from second browser, move to Team 2, start match, play a card
#    - Confirm DevTools Network shows clean wss://pathway-api.rowinbot.com WebSocket upgrade and zero CSP errors
```
