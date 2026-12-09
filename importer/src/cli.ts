#!/usr/bin/env node
import { parseArgs } from "node:util"
import { ZeplinClient, fetchProjectExport } from "./zeplin/client.js"
import { mapProject } from "./map/index.js"
import { connect, writeProject } from "./pb/index.js"
import { mapDesignTokens, writeFoundations } from "./tokens/index.js"

const HELP = `zeplin-import: import Zeplin projects into Design Handoff

Usage:
  zeplin-import projects
  zeplin-import import <zeplinProjectId...> [options]
  zeplin-import --help

Commands:
  projects    List your Zeplin projects (id, name, screens, status).
  import      Import one or more Zeplin projects: screens with all versions,
              images, layers, generated code, and design tokens.

Options for import:
  --all                 Import every active Zeplin project.
  --latest-only         Import only the latest version of each screen.
  --into <pbProjectId>  Import into an existing Design Handoff project.
                        Only valid with exactly one Zeplin project id.
  --no-tokens           Skip design tokens (foundations).
  --dry-run             Fetch and map, report what would be created, write nothing.
  --concurrency <N>     Max parallel requests to Zeplin (default 4).
  -h, --help            Show this help.

Environment:
  ZEPLIN_TOKEN              Zeplin personal access token (required).
  ZEPLIN_API_URL            Override the Zeplin API base URL (optional).
  DESIGN_HANDOFF_URL        Design Handoff base URL, e.g. http://localhost:8090
                            (required for import).
  DESIGN_HANDOFF_EMAIL      Email of a designer account, with
  DESIGN_HANDOFF_PASSWORD   its password, or
  DESIGN_HANDOFF_TOKEN      a designer user token instead.

Re-running is safe: versions already imported (content_hash zeplin:<versionId>)
are skipped. Progress goes to stderr, the summary to stdout. The exit code is 1
if any project had errors.
`

class UsageError extends Error {}

function log(msg: string): void {
  process.stderr.write(msg + "\n")
}

function requireEnv(name: string): string {
  const v = process.env[name]?.trim()
  if (!v) throw new UsageError(`${name} is not set.`)
  return v
}

function makeClient(concurrency?: number): ZeplinClient {
  const token = process.env.ZEPLIN_TOKEN?.trim()
  if (!token) {
    throw new UsageError(
      "ZEPLIN_TOKEN is not set. Create a personal access token in Zeplin (profile > Developer) and export it.",
    )
  }
  return new ZeplinClient({
    token,
    baseUrl: process.env.ZEPLIN_API_URL?.trim() || undefined,
    maxConcurrency: concurrency,
  })
}

async function cmdProjects(): Promise<number> {
  const client = makeClient()
  const projects = await client.listProjects()
  if (projects.length === 0) {
    process.stdout.write("No projects found.\n")
    return 0
  }
  const rows = projects.map((p) => [p.id, p.name, String(p.number_of_screens ?? "?"), p.status ?? ""])
  const head = ["ID", "NAME", "SCREENS", "STATUS"]
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)))
  const fmt = (r: string[]) => r.map((c, i) => c.padEnd(widths[i])).join("  ").trimEnd()
  process.stdout.write([fmt(head), ...rows.map(fmt)].join("\n") + "\n")
  return 0
}

interface ImportFlags {
  ids: string[]
  all: boolean
  latestOnly: boolean
  into?: string
  tokens: boolean
  dryRun: boolean
  concurrency?: number
}

async function cmdImport(f: ImportFlags): Promise<number> {
  if (f.all && f.ids.length > 0) throw new UsageError("Pass either project ids or --all, not both.")
  if (!f.all && f.ids.length === 0) throw new UsageError("Give at least one Zeplin project id, or use --all.")
  if (f.into && (f.all || f.ids.length !== 1)) {
    throw new UsageError("--into needs exactly one Zeplin project id.")
  }

  const client = makeClient(f.concurrency)
  const url = requireEnv("DESIGN_HANDOFF_URL")
  const email = process.env.DESIGN_HANDOFF_EMAIL?.trim()
  const password = process.env.DESIGN_HANDOFF_PASSWORD
  const authToken = process.env.DESIGN_HANDOFF_TOKEN?.trim()
  if (!(email && password) && !authToken) {
    throw new UsageError(
      "Set DESIGN_HANDOFF_EMAIL and DESIGN_HANDOFF_PASSWORD, or DESIGN_HANDOFF_TOKEN, for a designer account.",
    )
  }

  let ids = f.ids
  if (f.all) {
    const all = await client.listProjects()
    ids = all.filter((p) => (p.status ?? "active") === "active").map((p) => p.id)
    log(`Found ${ids.length} active project(s).`)
    if (ids.length === 0) return 0
  }

  const { pb, userId } = await connect({
    url,
    email: email && password ? email : undefined,
    password: email && password ? password : undefined,
    token: email && password ? undefined : authToken,
  })
  const tag = f.dryRun ? " (dry run)" : ""
  let failed = false

  for (const id of ids) {
    const lines: string[] = []
    try {
      log(`[${id}] fetching from Zeplin...`)
      const exported = await fetchProjectExport(client, id, {
        latestOnly: f.latestOnly,
        onProgress: (e) => log(`[${id}] fetched ${e.index}/${e.total}: ${e.screen}`),
      })
      const mapped = mapProject(exported)
      lines.push(`Project "${mapped.name}" (${id})${tag}`)

      const r = await writeProject(pb, mapped, {
        ownerId: userId,
        targetProjectId: f.into,
        downloadImage: (u) => client.downloadImage(u),
        dryRun: f.dryRun,
        imageConcurrency: f.concurrency,
        onProgress: (e) => {
          if (e.phase === "frame" || e.phase === "skip") {
            log(`[${id}] ${e.phase === "skip" ? "skip" : "frame"} ${e.current}/${e.total}: ${e.name}`)
          } else log(`[${id}] ${e.phase}: ${e.name}`)
        },
      })
      const verb = f.dryRun ? "would create" : "created"
      lines.push(`  project:  ${r.projectCreated ? verb : "existing"}${r.projectId ? ` (${r.projectId})` : ""}`)
      lines.push(`  sections: ${r.sectionsCreated} ${f.dryRun ? "would be created" : "created"}`)
      lines.push(`  frames:   ${r.framesCreated} ${f.dryRun ? "would be created" : "created"}, ${r.framesSkipped} skipped`)
      lines.push(`  layers:   ${r.layersCreated} ${f.dryRun ? "would be created" : "created"}`)
      lines.push(`  errors:   ${r.errors.length}`)
      for (const e of r.errors) lines.push(`    - ${e.screen} (${e.versionHash}): ${e.message}`)
      if (r.errors.length > 0) failed = true

      if (f.tokens) {
        try {
          log(`[${id}] design tokens...`)
          const tokens = await client.getDesignTokens(id)
          const source = mapDesignTokens(tokens, { projectId: id, projectName: mapped.name })
          const t = await writeFoundations(pb, source, { dryRun: f.dryRun })
          lines.push(
            t.skipped
              ? "  tokens:   unchanged"
              : `  tokens:   ${t.added} added, ${t.changed} changed, ${t.removed} removed${f.dryRun ? " (would apply)" : ""}`,
          )
        } catch (err) {
          failed = true
          lines.push(`  tokens:   error: ${errText(err)}`)
        }
      } else {
        lines.push("  tokens:   skipped (--no-tokens)")
      }
    } catch (err) {
      failed = true
      if (lines.length === 0) lines.push(`Project ${id}${tag}`)
      lines.push(`  errors:   1`)
      lines.push(`    - ${errText(err)}`)
    }
    process.stdout.write(lines.join("\n") + "\n")
  }
  return failed ? 1 : 0
}

function errText(err: unknown): string {
  let msg = err instanceof Error ? err.message : String(err)
  for (const name of ["ZEPLIN_TOKEN", "DESIGN_HANDOFF_PASSWORD", "DESIGN_HANDOFF_TOKEN"]) {
    const secret = process.env[name]
    if (secret) msg = msg.split(secret).join("[redacted]")
  }
  return msg
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      all: { type: "boolean" },
      "latest-only": { type: "boolean" },
      into: { type: "string" },
      "no-tokens": { type: "boolean" },
      "dry-run": { type: "boolean" },
      concurrency: { type: "string" },
    },
  })
  const [command, ...rest] = positionals
  if (values.help || !command || command === "help") {
    process.stdout.write(HELP)
    return values.help || command === "help" ? 0 : 1
  }
  let concurrency: number | undefined
  if (values.concurrency !== undefined) {
    concurrency = Number(values.concurrency)
    if (!Number.isInteger(concurrency) || concurrency < 1) throw new UsageError("--concurrency must be a positive integer.")
  }
  if (command === "projects") return cmdProjects()
  if (command === "import") {
    return cmdImport({
      ids: [...new Set(rest)],
      all: !!values.all,
      latestOnly: !!values["latest-only"],
      into: values.into,
      tokens: !values["no-tokens"],
      dryRun: !!values["dry-run"],
      concurrency,
    })
  }
  throw new UsageError(`Unknown command "${command}". Run with --help.`)
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code
  },
  (err) => {
    process.stderr.write(`Error: ${errText(err)}\n`)
    process.exitCode = err instanceof UsageError ? 2 : 1
  },
)
