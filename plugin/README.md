# Design Handoff — Figma Plugin

Extracts design specs (frames, layers, styles, generated CSS/Tailwind/React),
foundations (Figma variables and local styles) and library components from
Figma, and publishes them to a self-hosted Design Handoff server (PocketBase).

One build works with every server: people enter their server's address on the
plugin's first screen.

## Connecting and signing in

1. Enter the server address, e.g. `handoff.example.com`. The plugin checks it
   with `GET /api/design-handoff/info` and remembers it in
   `figma.clientStorage`. **Change server** on the sign-in screen switches.
2. Sign in with **Microsoft** or with an **email and password**. Which options
   appear depends on what the server has turned on.

### Microsoft

The plugin can't receive an OAuth redirect, so a browser approves the sign-in
(`backend/pb_hooks/plugin_auth.pb.js`):

1. The UI makes a 32-byte random secret with `crypto.getRandomValues`. The main
   thread registers a session with it (`POST /api/plugin-auth/sessions`) and
   gets back a session id and a confirmation code such as `K7Q-2MX`.
2. The plugin shows the code and opens `{server}/oauth/start?session=…`. That
   page shows the same code and asks the person to approve, as the account
   already signed in to the web app or after Microsoft sign-in.
3. The plugin polls `POST /api/plugin-auth/sessions/{id}/claim` with its
   secret and receives a fresh token once the session is approved.

The link alone can't sign anyone in: claiming needs the secret, which never
leaves the plugin.

Server setup: register an Azure AD app with redirect URI
`https://<server>/oauth/callback`, then enable Microsoft in PocketBase Admin →
Collections → `users` → OAuth2. A first Microsoft sign-in creates the account
as a **developer**; an admin promotes publishers to **designer**.

### Email and password

Uses the same `users` accounts as the web app (`auth-with-password`).

Designers can publish. Developers can sign in read-only; the publish buttons
are disabled and PocketBase's API rules reject writes anyway.

## What the buttons do

- **Publish** exports the selected frames: a 2× image (WebP when the browser
  can encode it, otherwise PNG; the scale steps down only if the file would
  exceed 15 MB), the layer tree and a spec per layer. Each publish creates a
  new version of each screen, except screens that haven't changed since their
  latest version. The plugin then lists a viewer link for each new version.
- **Sync foundations** mirrors this file's local variables and styles into the
  shared foundations catalogue. Each Figma file keeps its own slice; tokens are
  keyed by Figma id, so renames update in place.
- **Sync components** mirrors this file's local components and component sets
  into the shared catalogue. Structure is hashed first, so only new or changed
  components and variants export previews and upload. A component that fails
  doesn't stop the rest; the plugin lists the failures.

Both syncs merge into a shared row. If another designer saves at the same
time, the server answers 409 and the plugin re-reads and merges again.

## Architecture

| Code | Responsibility |
| --- | --- |
| `src/main/*` | Figma extraction (CSS engine, image export, foundations, components) and every request to PocketBase, with `fetch` from the main thread. Holds the server URL and the token. |
| `src/ui/*` | React UI: server, sign-in, dashboard and progress views. Re-encodes images to WebP with a canvas, which the main thread doesn't have. |
| `src/messages.ts` | The typed messages between the two. |

The main thread has no `FormData` or `TextEncoder`, so `multipart.ts` builds
multipart bodies by hand, with a UTF-8 encoder.

Publish flow: `PUBLISH → createBackendPayload → uploadData → PUBLISH_COMPLETE`,
all in the main thread. Uploads go project (PATCH) → frames (one multipart
request each, six at a time) → layers (by depth, through `/api/batch`) →
layer details (`/api/batch`).

## Development

```bash
npm install
npm run build        # → dist/code.js + dist/index.html
npm test             # unit tests; the integration test needs a PocketBase binary
npm run lint
npm run typecheck
```

In Figma Desktop: **Plugins → Development → Import plugin from manifest…** and
pick `manifest.json`. `npm run watch` rebuilds both bundles on change.

Optional build settings (`.env`, see `.env.example`):

- `VITE_API_URL` suggests a server on first run, e.g. for a team's own build or
  local development.
- `VITE_APP_URL` is the web app origin for that server, only when it isn't
  served by PocketBase itself (the Vite dev server on `:5173`).

`manifest.json` allows network access to any domain, because each team runs
its own server.

The integration test (`src/main/pbClient.integration.test.ts`) starts
PocketBase from `backend/`. Run `npm run fetch-pocketbase` in `backend/`
first, or set `PB_BIN`.
