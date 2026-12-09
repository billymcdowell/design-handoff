# Zeplin importer: plan

Goal: let a team move off Zeplin by importing their Zeplin projects into a
Design Handoff PocketBase: screens with their full version history, images,
inspectable layers with generated code, and design tokens.

Zeplin has no whole-project export file, so the importer reads the Zeplin REST
API (`https://api.zeplin.dev/v1`) with a personal access token and writes
through the same stock PocketBase records API and `/api/batch` the Figma
plugin uses. It is a Node CLI in `importer/`. No backend or schema changes.

## Data mapping

| Zeplin | Design Handoff |
|---|---|
| Project | `projects` (new, or `--into <pbProjectId>`) |
| Screen section | `sections` (matched by name, created if missing) |
| Screen | frames grouped by `name` |
| Screen version | one `frames` row, oldest first so the newest is Latest |
| Version `image_url` | downloaded, uploaded as `frames.image` |
| Version id | `frames.content_hash = "zeplin:<versionId>"`, so re-runs skip it |
| Layer tree | `layers` (frame-relative x/y from `rect.absolute`) |
| text / shape / group | `TEXT` / `RECTANGLE` / `GROUP`, `FRAME` if it has layout, `INSTANCE` if `component_name` |
| fills, borders, radius, shadows, blur, opacity | `layer_details.styles` |
| `content` + first `text_styles` range | `layer_details.typography` |
| `layout`, `constraints` | `layer_details.layout.autoLayout` / `constraints` |
| `component_name` | `layer_details.component = { kind: "INSTANCE", name }` |
| (generated) | `layer_details.code` = CSS / Tailwind / React |
| `source_id` when `source = figma` | `layers.figma_node_id` |
| Design tokens (colors, spacing, text styles) | `foundations` source `zeplin:<projectId>` |

Out of scope for now: notes and annotations (no collection for them),
components and styleguides (library), an in-app import page.

## Modules (`importer/src`)

The contract between modules is `model.ts` (mapped records) and
`zeplin/types.ts` (API types). Each module is owned by one subagent.

1. `zeplin/client.ts`: `ZeplinClient` with pagination, a concurrency cap,
   retry with backoff on 429/5xx (honours `Retry-After`), and
   `fetchProjectExport(client, projectId, { latestOnly })`.
2. `map/`: `mapProject(export) → MappedProject`, `mapScreenVersion`, and
   `codegen.ts` (`generateCode`). Pure functions, unit-tested on fixtures.
3. `pb/writer.ts`: `writeProject(pb, mapped, opts)`. Finds or creates the
   project and sections, skips versions whose `content_hash` already exists,
   uploads images individually, writes layers by depth and `layer_details` in
   `/api/batch` chunks of ≤50 with pre-generated ids, updates `frame_count`.
4. `tokens/`: `mapDesignTokens` and `writeFoundations`, a read-modify-write of
   the `foundations` singleton that replaces only the `zeplin:<projectId>`
   source, rebuilds `catalog` and counts, and appends a history entry.
5. `cli.ts`: `zeplin-import projects`, `zeplin-import import <projectId...>
   [--all] [--latest-only] [--into <id>] [--no-tokens] [--dry-run]`.
   Env: `ZEPLIN_TOKEN`, `DESIGN_HANDOFF_URL`, and `DESIGN_HANDOFF_EMAIL` +
   `DESIGN_HANDOFF_PASSWORD` or `DESIGN_HANDOFF_TOKEN`. The user must be a
   `designer`.

## Verification

- Unit tests (`node --test`) for the client (mocked fetch), mapper and codegen
  (fixtures), and token mapping.
- End to end: the repo's `backend/pocketbase` binary on a throwaway data dir,
  plus a fake Zeplin HTTP server serving fixtures. Import, check the records,
  run again and check nothing is duplicated.
- Not possible here: a run against real Zeplin (no account or token). The
  fixtures follow the documented schema; the first real run should be
  `--dry-run` on one small project.

## Waves

- Wave 1 (parallel): client, mapper + codegen, writer, tokens.
- Wave 2: CLI, end-to-end test, README; then review and fixes.
