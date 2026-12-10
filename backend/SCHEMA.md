# Design Handoff — Shared PocketBase Collection Schema

This is the **single shared contract** between the three parts of the app:

| Part | Role | Talks to PocketBase via |
| --- | --- | --- |
| `plugin/` (Figma plugin) | **Writer** — syncs screens, layers, tokens | Stock REST `POST/PATCH /api/collections/{name}/records` |
| `backend/` (PocketBase) | **Store** — hosts the collections + files | — (this schema) |
| `frontend/` (React SPA) | **Reader** — browse, inspect, version history | PocketBase JS SDK (`pb.collection(...)`) |

Data goes through PocketBase's stock records API with token auth; there are
no custom data endpoints (no `/api/frames/bulk`, no `X-API-Key`). The schema
is applied by [`pb_migrations/`](pb_migrations/), which are the only source
of truth for it: there is no schema JSON to import.

A few routes in [`pb_hooks/`](pb_hooks/) cover what the records API can't:

| Route | Purpose |
| --- | --- |
| `GET /api/design-handoff/info` | Public server info for the plugin's sign-in screen |
| `POST /api/design-handoff/mcp-token` | Long-lived read token for the MCP server (web app → **Connect an AI assistant**) |
| `POST /api/design-handoff/revoke-tokens` | Signs the user out everywhere, MCP tokens included |
| `GET /api/design-handoff/setup` | Server setup checklist for designers (web app → **Server setup**) |
| `/api/plugin-auth/sessions…` | One-time Microsoft sign-in relay for the Figma plugin (see `oauth_sessions`) |
| `/api/webhooks/…` | Webhook catalogue, test events, secret rotation and resends (see [`../docs/webhooks.md`](../docs/webhooks.md)) |

Hooks also keep `projects.frame_count` up to date and, with
`DH_KEEP_VERSIONS`, prune old versions (`frames.pb.js`).

> **Note for the plugin:** earlier plugin drafts referenced custom `*_id` fields
> and `/bulk` endpoints. Against stock PocketBase, use the **native relation
> field names below** (`project`, `frame`, `parent`, `layer`, `owner`) and the
> stock records API. Bulk writes use stock `POST /api/batch` (enabled by
> migration `1785666600_enable_batch_api.js`: maxRequests 50, timeout 30s).
> The plugin batches `layers` / `layer_details` as JSON chunks of ≤50 with
> client-pregenerated ids; frame PNG creates stay as individual multipart
> `POST /api/collections/frames/records` (PocketBase advises against large
> file uploads inside batch transactions).

---

## Collections

Built-in auth collections:

| Who | Collection | Login |
| --- | --- | --- |
| Designers | `users` (`role: designer`) | Microsoft OAuth2 (plugin) / email+password (web, until cutover) — publish from Figma plugin; manage in the web app |
| Developers | `users` (`role: developer`) | Same — read + copy only; plugin signs in but cannot publish |
| PocketBase Admin | `_superusers` | Admin UI (`/_/`) only — ops / schema; not required for day-to-day publishing |

**Plugin auth** goes through a browser: the plugin opens `/oauth/start`, the
person signs in there (Microsoft or an existing web session) and approves
the plugin's code, and the plugin claims a token (see `oauth_sessions`). New
Microsoft users are auto-provisioned as `developer` (see `pb_hooks/main.pb.js`);
an admin must set **role** to `designer` before they can publish. OAuth cannot
self-escalate role (update rule locks `role` against self-change).

Web app `/login` still supports email/password (and Admin `_superusers`) for
ops. Disable password auth on `users` in PocketBase Admin only after Microsoft
login is verified end-to-end.

```
_superusers  →  PocketBase Admin (API rules bypassed; ops only)
users        →  designers (write) + developers (read-only)
       └─ owns projects (relation target)
foundations  →  single-tenant singleton (slug=default); not per-user
component_libraries → singleton meta (slug=default) for library sync
library_components  → one row per synced COMPONENT / COMPONENT_SET
library_component_variants → per-variant preview + inspect layers
```

`projects.owner` always references a `users` id. When an
Admin creates a project in the web app, the app links (or creates) a `users` row
with the same email for that relation.

### 1. `projects`

| Field | Type | Notes |
| --- | --- | --- |
| `owner` | relation → `users` | required, single, cascade delete |
| `name` | text | required, min 1 |
| `thumbnail` | file | optional, 1 image |
| `thumbnail_url` | url | optional external fallback |
| `figma_file_url` | url | optional |
| `frame_count` | number (int) | number of screens (distinct frame names), kept by `pb_hooks` on frame create/delete |

### 2. `sections` — optional groupings of screens within a project

| Field | Type | Notes |
| --- | --- | --- |
| `project` | relation → `projects` | required, cascade delete |
| `name` | text | required, min 1 |
| `sort_order` | number | optional — display order in the project |

### 3. `frames`  — one row per version snapshot

| Field | Type | Notes |
| --- | --- | --- |
| `project` | relation → `projects` | required, cascade delete |
| `section` | relation → `sections` | optional — screen group; cleared if section deleted |
| `name` | text | required — **version-group key** |
| `width` | number | optional |
| `height` | number | optional |
| `thumbnail` | file | optional — thumbs `800x0` |
| `thumbnail_url` | url | optional |
| `image` | file | optional — main frame render (2× export, up to 20 MB); thumbs `800x0` for card previews and `1568x1568f` for the MCP server |
| `image_url` | url | optional external fallback |
| `figma_url` | url | optional deep link |
| `page_name` | text | optional — Figma page the screen was published from |
| `sort_order` | number | optional |

### 4. `layers`

| Field | Type | Notes |
| --- | --- | --- |
| `frame` | relation → `frames` | required, cascade delete |
| `parent` | relation → `layers` | optional self-reference, cascade delete |
| `name` | text | required |
| `type` | text | required; Figma node type (`FRAME`, `TEXT`, `RECTANGLE`, …). Plain text so new Figma node types don't fail a publish |
| `x`, `y`, `width`, `height` | number | frame-relative bounds |
| `clickable` | bool | overlay hit-testing (plugin sets `true`) |
| `sort_order` | number | z-order within siblings |
| `figma_node_id` | text | optional — raw Figma node id for deep links (max 512; nested instance ids can be long) |

### 5. `layer_details` — 1:1 with `layers`

| Field | Type | Notes |
| --- | --- | --- |
| `layer` | relation → `layers` | required, **unique**, cascade delete |
| `layout` | json | `{ position, dimensions, padding?, margin?, autoLayout?, constraints? }` |
| `styles` | json | `{ backgroundColor?, background?, imageFill?, borderRadius?, borderWidth?, borderColor?, borderStyle?, strokeAlign?, boxShadow?, textShadow?, filter?, backdropFilter?, transform?, opacity, effects?, backgroundColorToken?, borderColorToken?, effectStyle? }` — see below |
| `typography` | json | `{ fontFamily, fontSize, fontWeight, lineHeight, letterSpacing, color, textAlign, textDecoration?, textTransform?, characters?, textStyle?, colorToken?, segments? } \| null` |
| `code` | json | `{ css, tailwind, react }` |
| `component` | json | optional `{ kind, name, componentKey?, mainComponentKey?, mainComponentId?, mainComponentName?, componentSetKey?, componentSetId?, componentSetName?, variantProperties?, componentProperties? }` |

Style values are CSS, as Figma draws the layer:

- `backgroundColor` is set only for a single solid fill; `background` holds
  gradients or stacked fills; `imageFill` flags an image or video fill. A
  layer without fills has none of these.
- `opacity` is the layer's own opacity; fill opacity is part of the colours.
- `strokeAlign` says where Figma draws the stroke. Generated code uses
  `outline` for outside and centre strokes, and `border` for inside ones.
- `transform` is set on rotated layers (`rotate(-15deg)`). The layer row's
  `x`/`y`/`width`/`height` are then the box around the rotated shape, and
  the generated code uses the layer's own size.
- `typography.segments` lists each run of a text layer with mixed styles;
  the other typography fields then describe the longest run.

Layers published by older plugins have fewer fields; readers treat every
field as optional.

Token/style refs (optional, resolved at publish time). `cssVar` is the CSS
variable the foundations export defines; older publishes don't have it:

```jsonc
"backgroundColorToken": { "id": "VariableID:…", "name": "primary/burgundy", "cssVar": "--primary-burgundy" }
"borderColorToken":     { "id": "VariableID:…", "name": "border/default" }
"effectStyle":          { "id": "S:…", "name": "Elevation/MD" }
"textStyle":            { "id": "S:…", "name": "Body/Regular" }
"colorToken":           { "id": "VariableID:…", "name": "text/primary" }
```

`backgroundColorToken` / `borderColorToken` / `effectStyle` live under `styles`; `textStyle` / `colorToken` live under `typography`.

### 6. `foundations` — single-tenant singleton (organization catalog)

| Field | Type | Notes |
| --- | --- | --- |
| `slug` | text | required, **unique** — always `"default"` for this deploy |
| `data` | json | v2 multi-file token catalog + history (see below) |
| `variables_count` | number (int) | catalog tokens with `origin === "variable"` |
| `styles_count` | number (int) | catalog tokens with style origins (paint/text/effect/grid) |

One shared Foundations row for the whole PocketBase instance. Any **designer**
may sync from the plugin or remove a source in the web app. Developers
(and all authenticated users) can read it.

Publishing variables & styles from the plugin **mirrors by Figma file key**
into this singleton. Re-syncing from the same file replaces that file’s token
slice only; other files’ tokens are kept. Tokens are keyed by **Figma
variable/style id** (not name): renaming a variable updates `name` on the same
id and does not create a duplicate or leave a stale entry. Syncs with no
semantic changes skip the PocketBase write entirely.

### 7. `component_libraries` — singleton meta for the components catalog

| Field | Type | Notes |
| --- | --- | --- |
| `slug` | text | required, **unique** — always `"default"` |
| `data` | json | `{ version, sources[fileKey], history[] }` — multi-file sync bookkeeping |
| `components_count` | number (int) | total `library_components` rows |

Any **designer** may sync from the plugin or remove a source in the web app.
Developers (and all authenticated users) can read it.

### 8. `library_components` — one row per synced component / component set

| Field | Type | Notes |
| --- | --- | --- |
| `key` | text | required, **unique** — Figma `componentKey` (set or standalone) |
| `name` | text | display name |
| `kind` | select | `COMPONENT` \| `COMPONENT_SET` |
| `file_key` / `file_name` | text | source Figma file |
| `figma_node_id` | text | optional — deep link target (max 512) |
| `page_name` | text | Figma page the component lives on |
| `hidden` | bool | true when name or page starts with `.` / `_` |
| `preview` | file | default variant / set thumbnail |
| `variants` | json | slim summary `[{ key, name, properties, figma_node_id }]` |
| `tokens_used` | json | `[{ id, name }]` bound variables/styles |
| `description` | text | Figma description (editable docs later) |
| `content_hash` | text | skip no-op sync upserts |

Re-sync from the same file upserts by `key` and deletes keys that disappeared
from that file’s slice (tracked via `component_libraries.data.sources`).

### 9. `library_component_variants` — per-variant preview + inspect payload

| Field | Type | Notes |
| --- | --- | --- |
| `library_component` | relation → `library_components` | required, cascade delete |
| `key` | text | Figma variant / standalone component key |
| `name` | text | variant display name |
| `properties` | json | variant property map |
| `figma_node_id` | text | optional deep link target |
| `is_default` | bool | default variant for catalog thumbnail |
| `preview` | file | PNG export of this variant |
| `width` / `height` | number | design px for overlay alignment |
| `layers` | json | flattened overlay rows (x/y/w/h, parent, figma_node_id) |
| `layer_details` | json | map of figma node id → layout/styles/typography/code/component |
| `content_hash` | text | skip no-op variant upserts |

Unique on `(library_component, key)`.

### 10. `feedback` — product feedback about Design Handoff

| Field | Type | Notes |
| --- | --- | --- |
| `author` | relation → `users` | required — submitting user |
| `type` | select | required; `bug` \| `idea` \| `ux` |
| `message` | text | required, 1–5000 chars |
| `page` | text | optional — URL/path where it was submitted |

Any authenticated user can **create** (with `author = @request.auth.id`, or
Admin via a linked `users` row). List / view / update / delete are Admin-only
(null rules — review in Admin UI → Collections → `feedback`).

### 11. `oauth_sessions` — one-time sign-in relay for the Figma plugin

| Field | Type | Notes |
| --- | --- | --- |
| `secret_hash` | text (hidden) | SHA-256 of a secret only the plugin holds; needed to claim the sign-in |
| `code` | text | Confirmation code shown in both the plugin and the approval page |
| `user` | relation → `users` | Set when a signed-in user approves the session |
| `created` | autodate | Sessions expire after a few minutes |

Superuser-only: the plugin and the web app reach it through the
`/api/plugin-auth/sessions…` routes in `pb_hooks/plugin_auth.pb.js`. The
plugin creates a session and shows its code, the browser page shows the same
code and approves it, and the plugin claims a fresh token with its secret.
No token is stored, and the link alone can't be used to claim one.

### 12. `webhooks` — endpoints that receive app events

| Field | Type | Notes |
| --- | --- | --- |
| `owner` | relation → `users` | optional, cascade delete — empty when a PocketBase Admin created it; those receive every event |
| `name` | text | required, 1–100 |
| `url` | url | required — must be `http://` or `https://` |
| `all_events` | bool | send every event type, including ones added later |
| `events` | json | event types when `all_events` is off, e.g. `["frame.created"]` |
| `paused` | bool | paused webhooks queue no new events |
| `secret` | text | Standard Webhooks signing secret (`whsec_…`), generated by the server |

Hooks in `pb_hooks/webhooks.pb.js` check the URL and event list, generate the
secret on create and reject changes to it (rotate with
`POST /api/webhooks/{id}/rotate-secret`). Event types and payloads are in
[`../docs/webhooks.md`](../docs/webhooks.md).

### 13. `webhook_deliveries` — outbox and delivery log

| Field | Type | Notes |
| --- | --- | --- |
| `webhook` | relation → `webhooks` | required, cascade delete |
| `event` | text | event type, e.g. `frame.created` or `webhook.test` |
| `payload` | json | the exact body sent; the record id is the `webhook-id` header |
| `status` | select | `pending` (queued or waiting to retry) \| `succeeded` \| `failed` |
| `attempts` | number | attempts so far (max 8) |
| `next_attempt_at` | date | when the worker sends it next; empty once finished |
| `last_attempt_at` | date | |
| `response_status` | number | HTTP status of the last attempt, 0 with no response |
| `response_body` | text | first 2,000 characters of the last response |
| `error` | text | network error of the last attempt |
| `duration_ms` | number | |

Record hooks on the event collections write a `pending` row in the same
transaction as the change. A cron worker sends due rows and records each
attempt. Finished rows are deleted after 30 days.

---

## Versioning model (no versions table)

1. Each sync of a screen creates a **new `frames` row** with the same `name`,
   unless `content_hash` matches the latest version (unchanged → skipped).
2. All rows sharing `project` + `name` are versions of one screen.
3. Sort by `-updated,-created` — index 0 is **Latest**.
4. The frame-list page shows every row (duplicate names = version cards).
5. The frame switcher dedupes by `name` (keeps latest per name).
6. Deleting a version deletes only that `frames` row; `layers` and
   `layer_details` cascade automatically.
7. `frames.content_hash` stores a fingerprint of the PNG + layer tree so the
   plugin can skip duplicate versions on republish.
8. `frames.section` is optional. Assigning a screen to a section in the
   dashboard updates **all versions** with that `project` + `name`. On
   republish, the plugin copies `section` from the previous latest version.
9. Deleting a section clears `frames.section` (frames are not deleted).

---

## Field mapping (plugin payload ⇄ PocketBase ⇄ frontend type)

The plugin's internal camelCase payload maps to stock PocketBase fields. The
frontend reads the PocketBase fields directly.

| Plugin payload key | PocketBase field | Frontend type field |
| --- | --- | --- |
| `project.createdBy` | `projects.owner` | `Project.owner` |
| `project.figmaFileUrl` | `projects.figma_file_url` | `Project.figma_file_url` |
| `project.frameCount` | `projects.frame_count` | `Project.frame_count` |
| `frame.figmaUrl` | `frames.figma_url` | `Frame.figma_url` |
| `frame.pageName` | `frames.page_name` | `Frame.page_name` |
| `layer.id` (Figma) | `layers.figma_node_id` | `Layer.figma_node_id` |
| `layerDetail.component` | `layer_details.component` | `LayerDetail.component` |
| `frameDetail.imageUrl` (http) | `frames.image_url` | `Frame.image_url` |
| `frameDetail.imageUrl` (data:) | `frames.thumbnail` (file) | `Frame.thumbnail` |
| `frame` → parent screen | `frames.project` | `Frame.project` |
| `frame` → optional group | `frames.section` | `Frame.section` |
| `layer` → owning frame | `layers.frame` | `Layer.frame` |
| `layer.parentId` | `layers.parent` | `Layer.parent` |
| `layerDetail` → `layers.id` | `layer_details.layer` | `LayerDetail.layer` |
| `layerDetail.layout/styles/typography/code` | same-named json fields | same |
| `FoundationalExport` (merged) | `foundations.data` | `Foundation.data` |

**Layer upload order:** create layers breadth-first by depth so a child's
`parent` can reference the already-created parent record's PocketBase id.
Keep a `figmaNodeId → pocketbaseId` map while uploading; write `layer_details`
after all layers exist. (Optionally enable *Allow custom record id* on `layers`
in the Admin UI to preserve Figma node ids directly.)

---

## `foundations.data` shape

Multi-file **mirror** of the organization catalog. Each Figma file that syncs
local variables & styles is stored under `sources[<fileKey>]` as an
**id-keyed** token map (Figma `VariableID:…` / style ids). `catalog` is the
flattened union for the Foundations viewer (colliding *display names* across
files get a `` `${fileName} / ${name}` `` prefix; identity remains the Figma
id). `history` is a capped changelog (last 50 entries). Non-v2 payloads are
discarded on the next sync (no backwards compat).

A rename in Figma keeps the same catalog key and only changes `name` (logged
as a field diff). Empty syncs do not append history and do not PATCH PocketBase.

```jsonc
{
  "version": 2,
  "sources": {
    "<fileKey>": {
      "fileKey": "abc",
      "fileName": "Design System",
      "updatedAt": "2026-08-02T12:00:00.000Z",
      "tokens": {
        "VariableID:1": {
          "id": "VariableID:1",
          "name": "primary/500",
          "sourceFileKey": "abc",
          "sourceFileName": "Design System",
          "category": "color",
          "origin": "variable",
          "collectionName": "Colors",
          "modes": [{ "modeId": "m1", "name": "Light" }],
          "valuesByMode": {
            "m1": { "kind": "color", "hex": "#2563EB", "css": "rgba(37, 99, 235, 1)" }
          },
          "css": "rgba(37, 99, 235, 1)"
        },
        "S:effect1:shadow": {
          "id": "S:effect1:shadow",
          "name": "Elevation / 2",
          "category": "shadow",
          "origin": "effect",
          "value": {
            "kind": "shadow",
            "x": 0, "y": 4, "blur": 8, "spread": 0,
            "color": "rgba(0,0,0,0.2)", "opacity": 0.2, "inset": false
          },
          "css": "box-shadow: 0px 4px 8px 0px rgba(0,0,0,0.2)"
        }
      }
    }
  },
  "catalog": { /* flatten of all sources.tokens */ },
  "history": [
    {
      "id": "h_…",
      "at": "2026-08-02T12:00:00.000Z",
      "fileKey": "abc",
      "fileName": "Design System",
      "summary": {
        "kind": "diff", // or "initial" | "source_removed"
        "added": [{ "id": "…", "name": "primary/500", "category": "color" }],
        "removed": [],
        "changed": [{
          "id": "…", "name": "primary/600", "category": "color",
          "changes": [{ "path": "valuesByMode.Light", "before": {…}, "after": {…} }]
        }],
        "counts": { "tokens": 42 } // present on initial / source_removed
      }
    }
  ]
}
```

Categories (type-first): `color`, `typography`, `number` (+ `numberKind`:
spacing|radius|other), `shadow`, `blur`, `grid`, `other`. Effect styles that
contain both shadows and blurs are split into synthetic ids
`` `${styleId}:shadow` `` / `` `${styleId}:blur` ``.

`variables_count` / `styles_count` on the record count catalog tokens by
`origin === "variable"` vs everything else.

---

## API access rules (role-scoped)

All authenticated users can **list/view** every record. Mutations require
`@request.auth.role = "designer"`.

| Collection | List / View | Create / Update / Delete |
| --- | --- | --- |
| `projects` | any authed user | designer only (create also requires `owner = @request.auth.id`) |
| `sections` | any authed user | designer only |
| `frames` | any authed user | designer only |
| `layers` | any authed user | designer only |
| `layer_details` | any authed user | designer only |
| `foundations` | any authed user | designer only (singleton `slug=default`) |
| `component_libraries` | any authed user | designer only (singleton `slug=default`) |
| `library_components` | any authed user | designer only |
| `library_component_variants` | any authed user | designer only |
| `feedback` | Admin only | create: any authed user (`author = self`, or Admin); update/delete: Admin only |
| `webhooks` | owner only | create/update: designer, as `owner = self`; delete: owner. Admins manage all |
| `webhook_deliveries` | the webhook's owner | server only (hooks) |

---

## Applying the schema

With the `pocketbase` binary (`npm run fetch-pocketbase`) or Docker:

```bash
# from backend/, with the pocketbase binary present:
./pocketbase migrate up
./pocketbase serve         # admin at /_/ , API at /api/
```

Docker applies the same `pb_migrations/` on boot (`docker-entrypoint.sh`). After
pulling schema/migration changes, rebuild so the image gets the new files:

```bash
docker compose up -d --build
```

`1785667200_component_libraries.js` adds `component_libraries` (singleton
meta) and `library_components` (per-component rows with preview files).

`1785667400_library_component_variants.js` adds `page_name` / `hidden` on
`library_components` and the `library_component_variants` collection (per-variant
preview + inspect JSON). Re-sync components from Figma afterward.

`1785667300_figma_node_id_max_length.js` raises `figma_node_id` max from 64
to 512 on `layers` and `library_components` (nested instance ids exceeded 64).

`1785667100_foundations_singleton_slug.js` wipes foundations rows, replaces
per-user `owner` with unique `slug` (`default` singleton), and lets any
designer write. Re-sync from Figma afterward.

`1785666300_foundations_v2_catalog.js` updates foundations field help and clears
non-v2 `data` blobs (re-sync from Figma afterward).

`1785666600_enable_batch_api.js` enables `POST /api/batch` (maxRequests 50,
timeout 30s) so the plugin can chunk layer / layer_detail creates.

Then create login users as needed:

- **Designers:** Admin → Collections → `users` → New (role `designer`). They
  sign into the Figma plugin and web app with email/password.
- **Developers:** Admin → Collections → `users` → New (role `developer`).

No public signup / password-reset flows exist by design.

> If you already have `users` rows from before the rename, migration
> `1785666700_rename_super_to_designer.js` maps `role=super` → `designer`.
