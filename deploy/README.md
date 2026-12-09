# Deploying Quarry

One server runs the service (Node 22) behind Caddy, which also serves the web app.

| Piece           | Where                                               | How                                                                   |
| --------------- | --------------------------------------------------- | --------------------------------------------------------------------- |
| Service         | `/opt/quarry/apps/service`, user `quarry`           | `deploy/quarry-service.service` (systemd)                             |
| Secrets         | `/etc/quarry/service.env`, mode 600, owner `quarry` | from `apps/service/.env.example`                                      |
| Web app         | `/var/www/quarry`                                   | `pnpm --filter @quarry/web... build`, copy `apps/web/dist`            |
| HTTPS           | Caddy                                               | `deploy/Caddyfile`                                                    |
| Packs and names | `/var/lib/quarry`                                   | made by systemd (`StateDirectory`), the only place the service writes |

The house key signs the hounds' turns and funds guests. Generate it on the server, never copy it
elsewhere, and make it the contract's house with `setHouse` (the contract owner calls it).

```bash
pnpm install --frozen-lockfile
pnpm --filter @quarry/service... build
pnpm --filter @quarry/web... build
```

Checks: `curl -s https://<host>/api/health` returns `"ok": true` and the house address; the site loads
and "Start a chase" reaches round 1.
