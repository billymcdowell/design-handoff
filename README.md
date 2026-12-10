# Design Handoff

Self-hostable design handoff tool: sync Figma frames into PocketBase, then inspect layout, styles, and generated CSS/Tailwind/React in the web app.

| Part | Role |
| --- | --- |
| `backend/` | PocketBase (API, auth, file storage, schema) |
| `frontend/` | React SPA (viewer) — built into PocketBase `pb_public` |
| `plugin/` | Figma plugin (publisher) |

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

Then:

1. Admin → **Collections → `users` → OAuth2** — enable **Microsoft** with your
   Azure AD client ID/secret (redirect URI `http://localhost:8090/oauth/callback`
   for local Docker). Keep password auth enabled until Microsoft login is verified.
2. Sign in from the Figma plugin with **Sign in with Microsoft**. First-time
   Microsoft users are created as `developer`; promote publishers to `designer`
   in Admin → Collections → `users`.
3. Web app `/login` still accepts email/password (and Admin) for ops. Point the
   plugin at your server via `VITE_API_URL` / `VITE_APP_URL` (see `plugin/`).

On first start the container runs `pocketbase migrate up`, which creates all collections (`projects`, `sections`, `frames`, `layers`, `layer_details`, `foundations`, `feedback`, `oauth_sessions`, plus the `users.role` field). Rebuild after schema/migration changes so Docker picks them up:

```bash
docker compose up -d --build
```

Existing volumes keep their data; new migrations (including foundations v2 field help + clearing pre-v2 foundations JSON) apply on boot. Re-sync foundations from the Figma plugin after upgrading.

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

```bash
# backup
tar -czf design-handoff-backup.tgz -C ./data pb_data

# restore (with stack stopped)
tar -xzf design-handoff-backup.tgz -C ./data
```

### Optional environment

Copy `.env.example` only if you need these:

| Variable | Purpose |
| --- | --- |
| `PORT` | Host port (default `8090`) |
| `PB_SUPERUSER_EMAIL` / `PB_SUPERUSER_PASSWORD` | Skip the installer and create the admin non-interactively (CI) |

---

## Figma plugin

```bash
cd plugin
cp .env.example .env
# set VITE_API_URL to your PocketBase origin, e.g. http://localhost:8090
# optional VITE_APP_URL when the web app is on a different origin (e.g. Vite :5173)
# for a remote host, also add that origin to manifest.json → networkAccess.allowedDomains
npm install
npm run build
```

In Figma Desktop: **Plugins → Development → Import plugin from manifest…** → select `plugin/manifest.json`.

Auth: **Sign in with Microsoft** (Azure AD must be configured on PocketBase `users` OAuth2). Only `role = designer` can publish. Details in [`plugin/README.md`](plugin/README.md).

---

## Local development (without Docker)

```bash
# Terminal 1 — PocketBase
cd backend
# download PocketBase for your OS from https://pocketbase.io/docs/ , then:
./pocketbase serve   # http://127.0.0.1:8090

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

---

## MCP server (AI specs)

A local stdio [MCP](https://modelcontextprotocol.io/) server in [`mcp/`](mcp/) lets an AI pull full frame specs (layout, styles, typography, CSS/Tailwind/React) from a design-handoff `/frame/{frameId}` URL.

```bash
cd mcp && npm install
```

Configure Cursor with `DESIGN_HANDOFF_URL` + `DESIGN_HANDOFF_TOKEN` — see [`mcp/README.md`](mcp/README.md).

---

## Webhooks

Designers and admins can add webhooks under **Webhooks** in the web app. Each
one sends a signed JSON `POST` to your URL when something happens, such as a
frame being published or a project being deleted, so tools like n8n, Zapier or
Power Automate can start a flow. Set PocketBase Admin → Settings → **Application
URL** so links in the payloads point at your server. Events, payloads and
signature checks are described in [`docs/webhooks.md`](docs/webhooks.md).

---

## Tests

The tests are end to end. Each suite starts its own throwaway PocketBase from
`backend/pb_migrations` and `backend/pb_hooks`, so they never touch your data.
Download the PocketBase version the Dockerfile pins once:

```bash
cd backend && npm run fetch-pocketbase
```

| Suite | What it covers | Run |
| --- | --- | --- |
| `backend/tests` | API rules, hooks, migrations and webhooks | `cd backend && npm test` |
| `mcp/src/**/*.test.ts` | The MCP server over stdio, as an AI client uses it | `cd mcp && npm test` |
| `plugin/src/**/*.test.ts` | The plugin's PocketBase client publishing to a real server | `cd plugin && npm test` |
| `e2e/` | The web app in Chromium, served by PocketBase as in production | `cd e2e && npm install && npm test` |

`e2e` builds the web app into `backend/pb_public` first; set `E2E_SKIP_BUILD=1`
to reuse the last build. `npx playwright install chromium` downloads the
browser if you don't have it.

---

## License

Add a license before publishing if you want to clarify reuse terms (e.g. MIT).
