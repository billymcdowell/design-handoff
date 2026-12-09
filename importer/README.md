# Zeplin importer

CLI that moves Zeplin projects into Design Handoff. It reads the Zeplin REST API with a personal access token and writes through the stock PocketBase API, the same way the Figma plugin does. No backend or schema changes.

## What it imports

- Projects, screen sections and screens, with every screen version (oldest first, so the newest is Latest).
- The screen image of each version, stored as the frame image.
- The layer tree of each version, with layout, styles, typography, component names and generated CSS / Tailwind / React.
- Design tokens (colors, spacing, text styles) into Foundations.

Not imported yet: notes and annotations, components and styleguides.

## Prerequisites

- Node 22 or newer.
- A Zeplin personal access token: Zeplin profile, **Developer**, **Create new token**.
- A Design Handoff account with role `designer` (set in PocketBase Admin, collection `users`). Developers cannot write.

```bash
cd importer
npm install
npm run build
```

## Environment

| Variable | Meaning |
| --- | --- |
| `ZEPLIN_TOKEN` | Zeplin personal access token. Required. |
| `ZEPLIN_API_URL` | Override the API base (default `https://api.zeplin.dev/v1`). Used by tests. |
| `DESIGN_HANDOFF_URL` | PocketBase base URL, e.g. `http://localhost:8090`. |
| `DESIGN_HANDOFF_EMAIL`, `DESIGN_HANDOFF_PASSWORD` | Designer account credentials. |
| `DESIGN_HANDOFF_TOKEN` | A designer user token, instead of email and password. |

`projects` needs only `ZEPLIN_TOKEN`. Tokens and passwords are never printed.

## Commands

```bash
# List your Zeplin projects (id, name, screens, status)
node dist/cli.js projects

# Import one or more projects
node dist/cli.js import <zeplinProjectId> [<zeplinProjectId> ...]

# Every active project
node dist/cli.js import --all

# Import into an existing Design Handoff project (one Zeplin id only)
node dist/cli.js import <zeplinProjectId> --into <pbProjectId>
```

During development use `npm run dev -- <command>` instead of `node dist/cli.js`.

| Option | Effect |
| --- | --- |
| `--all` | Import every active project. |
| `--latest-only` | Only the latest version of each screen. |
| `--into <pbProjectId>` | Write into an existing project. |
| `--no-tokens` | Skip design tokens. |
| `--dry-run` | Fetch and map, report what would be created, write nothing. |
| `--concurrency N` | Parallel requests (default 4). |

Progress goes to stderr and a per-project summary (created, skipped, errors, tokens added and changed) to stdout. The exit code is 1 if any project had errors.

## Recommended first run

The importer has not run against the live Zeplin API, so start small:

```bash
export ZEPLIN_TOKEN=... DESIGN_HANDOFF_URL=http://localhost:8090
export DESIGN_HANDOFF_EMAIL=you@example.com DESIGN_HANDOFF_PASSWORD=...
node dist/cli.js projects
node dist/cli.js import <smallProjectId> --dry-run --latest-only
node dist/cli.js import <smallProjectId> --latest-only
```

Check the result in the web app, then re-run without `--latest-only` to add the history.

## Re-runs

Each imported version gets `content_hash = zeplin:<versionId>`. A re-run skips versions that already exist, so it is safe to run again after new versions appear in Zeplin; only the new ones are added. Sections are matched by name, and the project is found again by name and owner unless you pass `--into`. Design tokens are replaced only under the source `zeplin:<projectId>`; a run with no token changes writes nothing.

## Mapping

| Zeplin | Design Handoff |
| --- | --- |
| Project | `projects` (new, or `--into`) |
| Screen section | `sections`, matched by name |
| Screen | frames grouped by `name` |
| Screen version | one `frames` row, `content_hash = zeplin:<versionId>` |
| Version `image_url` | `frames.image` |
| Layer tree | `layers`, frame-relative x/y |
| text / shape / group | `TEXT` / `RECTANGLE` / `GROUP`; `FRAME` with layout; `INSTANCE` with a component name |
| fills, borders, radius, shadows, blur, opacity | `layer_details.styles` |
| `content` and first text style range | `layer_details.typography` |
| `layout`, `constraints` | `layer_details.layout` |
| `component_name` | `layer_details.component` |
| (generated) | `layer_details.code` |
| `source_id` when source is Figma | `layers.figma_node_id` |
| Design tokens | `foundations`, source `zeplin:<projectId>` |

## Known limitations

- Zeplin rate limits are undocumented. The client retries with backoff on 429 and 5xx and honours `Retry-After`; lower `--concurrency` if you hit them.
- Zeplin doesn't document how long image URLs stay valid. The importer fetches a whole project's versions first, then downloads images, so on a very large project an early URL could expire before its download. If downloads fail with 403, import fewer projects per run or use `--latest-only`.
- `frames.image` accepts at most 10 MB. A longer @2x/@3x screen fails with a clear error; raise `maxSize` on `frames.image` in PocketBase Admin and re-run (finished versions are skipped).
- Token references on layers are not available from the API, so layers carry resolved values only.
- Only the first text style range of a text layer is used.
- Gradient angles are unverified against real data.
- Untested against the live Zeplin API; tests use a fake server and a local PocketBase.

## Tests

```bash
npm test
```

The end-to-end test needs the `backend/pocketbase` binary (or `POCKETBASE_BIN`) and skips without it.
