# Design Handoff

Self-hostable design handoff tool: sync Figma frames into PocketBase, then inspect layout, styles, and generated CSS/Tailwind/React in the web app.

| Part | Role |
| --- | --- |
| `backend/` | PocketBase (API, auth, file storage, schema) |
| `frontend/` | React SPA (viewer) — built into PocketBase `pb_public` |
| `plugin/` | Figma plugin (publisher) |
| `mcp/` | MCP server, so AI coding assistants can read specs |

---

## Quick start (Docker)

Requires [Docker](https://docs.docker.com/get-docker/). No `.env` file required.

```bash
git clone https://github.com/YOUR_USER/design-handoff.git
cd design-handoff
docker compose up -d --build
```

On **first boot** (only if no admin exists yet), PocketBase prints a one-time installer URL:

```bash
docker compose logs | grep 'Launch the URL' -A1
# → http://0.0.0.0:8090/_/#/pbinstall/<token>
# open http://localhost:8090/_/#/pbinstall/<token>
```

If you already have a `.env` with `PB_SUPERUSER_EMAIL` / `PB_SUPERUSER_PASSWORD`, the admin is created automatically and **no installer URL appears** — just open http://localhost:8090/_/ and sign in with those credentials.

| URL | What |
| --- | --- |
| http://localhost:8090 | App |
| http://localhost:8090/_/ | PocketBase Admin |

Then set up sign-in. Choose one or both:

- **Email and password.** Create people in Admin → **Collections → `users`**
  with role `designer` (can publish and edit) or `developer` (read only).
- **Microsoft.** In Admin → **Collections → `users` → OAuth2**, enable
  Microsoft with your Azure AD client ID and secret (redirect URI
  `https://<your server>/oauth/callback`). New Microsoft users are created as
  `developer`; promote publishers to `designer`. Set
  `DH_ALLOWED_EMAIL_DOMAINS` to limit who can sign up.

Sign in to the web app as a designer and open **Server setup** in the
sidebar. It checks the server address, sign-in, email, backups, storage, rate
limits and proxy settings, and says what to change.

The container applies `backend/pb_migrations` on every start. After pulling
changes, rebuild so the image gets the new files; existing data is kept:

```bash
docker compose up -d --build
```

### Persisting data (DB + images)

Everything durable lives under `/pb/pb_data` inside the container:

| Path | Contents |
| --- | --- |
| `pb_data/data.db` | Collections, users, projects, frames, layers… |
| `pb_data/auxiliary.db` | PocketBase internal/aux data |
| `pb_data/storage/` | Uploaded files (frame PNGs, thumbnails) |

**Default — named Docker volume** (already in `docker-compose.yml`):

```bash
docker compose up -d --build
docker compose down          # stop (keeps data)
docker compose down -v       # stop + wipe volume (resets admin + all uploads)
```

**Host folder bind mount** (easy to back up / inspect images on disk):

```bash
mkdir -p ./data/pb_data
docker compose -f docker-compose.yml -f docker-compose.bind.yml up -d --build
```

That writes to `./data/pb_data` on your machine. After a Figma publish you should see files under `./data/pb_data/storage/`.

The server runs as a `pocketbase` user with uid 1000, not root. On start, the
container gives that user ownership of the data folder if it doesn't own it
yet (volumes from older, root-run images are fixed up this way). To keep a
different owner, run the container with `user: "<uid>:<gid>"` and make sure
that user can write the folder.

```bash
# backup
tar -czf design-handoff-backup.tgz -C ./data pb_data

# restore (with stack stopped)
tar -xzf design-handoff-backup.tgz -C ./data
```

Or let PocketBase make backups: set `DH_BACKUP_CRON` (below), or configure
**Settings → Backups** in Admin, which can also upload them to S3.

### Configuration

Everything is optional. Set these in `.env` (copy `.env.example`); Compose
passes them to the container. Changes apply on restart.

| Variable | Purpose |
| --- | --- |
| `PORT` | Host port (default `8090`) |
| `PB_SUPERUSER_EMAIL` / `PB_SUPERUSER_PASSWORD` | Create the admin without the installer (CI, automation) |
| `PB_ENCRYPTION_KEY` | 32 characters. Encrypts the secrets PocketBase stores (SMTP and S3 passwords, OAuth client secrets). Existing installs can turn it on; settings are encrypted the next time they are saved. Keep the key safe: without it the server can't read those settings |
| `DH_PRIVATE_FILES` | `true` makes uploaded images need a short-lived file token, so a copied image link doesn't show designs to people without an account. The web app, plugin and MCP server handle the tokens |
| `DH_ALLOWED_EMAIL_DOMAINS` | Comma-separated domains, e.g. `example.com`. Only these emails can sign up with Microsoft |
| `DH_KEEP_VERSIONS` | Keep only the newest N versions of each screen (checked hourly). `0` or unset keeps all |
| `DH_BACKUP_CRON` | Cron expression for scheduled backups, e.g. `0 3 * * *` |
| `DH_BACKUP_KEEP` | Backups to keep with `DH_BACKUP_CRON` (default `7`) |

**Behind a reverse proxy** (Caddy, nginx, Traefik, a load balancer): in
Admin → **Settings → Application**, set the app URL to the public address,
and under **User IP proxy headers** add the header your proxy sends with the
client IP (usually `X-Forwarded-For` or `X-Real-IP`). Without it, rate limits and
logs see every request as coming from the proxy. **Server setup** in the web
app shows both.

The image has a health check that calls `/api/health`, so `docker ps` and
orchestrators show whether the server is up.

---

## Figma plugin

```bash
cd plugin
npm install
npm run build
```

In Figma Desktop: **Plugins → Development → Import plugin from manifest…** → select `plugin/manifest.json`.

One build works with every server: on first run the plugin asks for your server's address and checks it. Sign in with email and password or Microsoft, whichever the server has turned on. Only `role = designer` can publish. Details in [`plugin/README.md`](plugin/README.md).

---

## Local development (without Docker)

```bash
# Terminal 1 — PocketBase
cd backend
npm run fetch-pocketbase   # the version the Dockerfile pins, checksum-verified
./pocketbase serve         # http://127.0.0.1:8090

# Terminal 2 — Vite frontend
cd frontend
npm install
npm run dev          # http://localhost:5173  (API → :8090)
```

Production-style local build (SPA served by PocketBase):

```bash
cd frontend && npm run build   # → backend/pb_public
cd ../backend && ./pocketbase serve
```

Schema is applied by `backend/pb_migrations` on first start. See [`backend/SCHEMA.md`](backend/SCHEMA.md).

### Tests

Each package has `npm test`. The backend tests, and the server tests in the
frontend and `mcp/`, start a throwaway PocketBase from `backend/pocketbase`
(run `npm run fetch-pocketbase` in `backend/` first) or `PB_BIN`; without
one, the frontend and MCP server tests skip.

```bash
cd backend && npm test
cd frontend && npm run lint && npm test
cd plugin && npm run lint && npm test
cd mcp && npm test
cd e2e && npm install && npm test
```

`e2e/` runs the web app in Chromium, served by PocketBase as in production. It
builds the web app into `backend/pb_public` first; set `E2E_SKIP_BUILD=1` to
reuse the last build. `npx playwright install chromium` downloads the browser
if you don't have it.

---

## MCP server (AI specs)

A local stdio [MCP](https://modelcontextprotocol.io/) server in [`mcp/`](mcp/) lets an AI assistant read a screen from a design-handoff `/frame/{frameId}` URL: an image of it plus every layer's layout, styles, typography and component, and generated CSS/Tailwind/React on request.

```bash
cd mcp && npm install
```

In the web app, choose **Connect an AI assistant** in the sidebar to create a token and a ready-made config for Cursor or Claude. See [`mcp/README.md`](mcp/README.md).

---

## Webhooks

Designers can add webhooks under **Webhooks** in the web app, and admins in
PocketBase Admin under `webhooks`. Each one sends a signed JSON `POST` to your
URL when something happens, such as a frame being published or a project being
deleted, so tools like n8n, Zapier or Power Automate can start a flow. Set
PocketBase Admin → Settings → **Application URL** so links in the payloads point
at your server. Events, payloads and signature checks are described in
[`docs/webhooks.md`](docs/webhooks.md).

---

## License

Add a license before publishing if you want to clarify reuse terms (e.g. MIT).
