// Starts the MCP server over stdio, as an AI client would, against a throwaway
// PocketBase built from backend/pb_migrations and pb_hooks. Skipped when no
// PocketBase binary is available (see backend/package.json → fetch-pocketbase).

import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import path from "node:path"
import { after, before, describe, test } from "node:test"
import { fileURLToPath } from "node:url"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"

const mcpDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const backendDir = path.resolve(mcpDir, "../backend")
const hasPocketBase = existsSync(process.env.PB_BIN || path.join(backendDir, "pocketbase"))

type Json = Record<string, unknown>
type Server = {
  url: string
  stop(): Promise<void>
  api(p: string, opts?: Json): Promise<{ status: number; body: Json & { id: string } }>
  setRateLimits(enabled: boolean): Promise<void>
  createUser(email: string, role: string): Promise<{ token: string; record: Json & { id: string } }>
}

/** A foundations catalog as the plugin syncs it (see backend/SCHEMA.md). */
const SOURCE = { sourceFileKey: "ds", sourceFileName: "Design System" }
const MODES = [
  { modeId: "m1", name: "Light" },
  { modeId: "m2", name: "Dark" },
]
const TOKENS = {
  "VariableID:1": {
    ...SOURCE,
    id: "VariableID:1",
    name: "color/primary",
    category: "color",
    origin: "variable",
    collectionName: "Colors",
    modes: MODES,
    valuesByMode: {
      m1: { kind: "color", hex: "#2563EB", css: "rgba(37, 99, 235, 1)" },
      m2: { kind: "color", hex: "#60A5FA", css: "rgba(96, 165, 250, 1)" },
    },
  },
  "VariableID:2": {
    ...SOURCE,
    id: "VariableID:2",
    name: "color/link",
    category: "color",
    origin: "variable",
    collectionName: "Colors",
    modes: MODES,
    valuesByMode: {
      m1: { kind: "alias", aliasName: "color/primary" },
      m2: { kind: "alias", aliasName: "color/primary" },
    },
    resolvedByMode: {
      m1: { value: { kind: "color", css: "rgba(37, 99, 235, 1)" } },
      m2: { value: { kind: "color", css: "rgba(96, 165, 250, 1)" } },
    },
  },
  "VariableID:3": {
    ...SOURCE,
    id: "VariableID:3",
    name: "Space/MD",
    category: "number",
    numberKind: "spacing",
    origin: "variable",
    collectionName: "Spacing",
    codeSyntax: { WEB: "var(--space-md-custom)" },
    modes: [{ modeId: "s1", name: "Default" }],
    valuesByMode: { s1: { kind: "number", value: 16 } },
  },
  "S:effect1:shadow": {
    ...SOURCE,
    id: "S:effect1:shadow",
    name: "Elevation / 2",
    category: "shadow",
    origin: "effect",
    value: { kind: "shadow", x: 0, y: 4, blur: 8, spread: 0, color: "rgba(0,0,0,0.2)" },
  },
}

describe("MCP server over stdio", { skip: !hasPocketBase }, () => {
  let server: Server
  let token: string
  let designerId: string
  let client: Client

  const create = async (collection: string, json: Json) => {
    const res = await server.api(`/api/collections/${collection}/records`, { method: "POST", token, json })
    if (res.status !== 200) throw new Error(`${collection}: ${JSON.stringify(res.body)}`)
    return res.body
  }

  const callJson = async (name: string, args: Json = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      content: { type: string; text: string }[]
      isError?: boolean
    }
    assert.ok(!result.isError, result.content[0]?.text)
    return JSON.parse(result.content[0].text)
  }

  before(async () => {
    const helpers = await import(path.join(backendDir, "tests/helpers.mjs"))
    server = await helpers.startServer()
    await server.setRateLimits(false)
    const designer = await server.createUser("mcp@example.com", "designer")
    token = designer.token
    designerId = designer.record.id

    client = new Client({ name: "design-handoff-tests", version: "1.0.0" })
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["--import", "tsx", "src/index.ts"],
        cwd: mcpDir,
        env: { ...(process.env as Record<string, string>), DESIGN_HANDOFF_URL: server.url, DESIGN_HANDOFF_TOKEN: token },
        stderr: "pipe",
      }),
    )
  })

  after(async () => {
    await client?.close()
    await server?.stop()
  })

  test("lists get_foundations with its filters", async () => {
    const { tools } = await client.listTools()
    const tool = tools.find((t) => t.name === "get_foundations")
    assert.ok(tool, "get_foundations is registered")
    assert.deepEqual(Object.keys(tool.inputSchema.properties ?? {}).sort(), ["category", "query"])
  })

  test("says when nothing has been synced yet", async () => {
    const result = await callJson("get_foundations")
    assert.equal(result.token_count, 0)
    assert.match(result.note, /No foundations/)
  })

  describe("after a sync", () => {
    before(async () => {
      await create("foundations", {
        slug: "default",
        data: { version: 2, sources: { ds: { fileKey: "ds", fileName: "Design System", tokens: TOKENS } }, catalog: TOKENS, history: [] },
        variables_count: 3,
        styles_count: 1,
      })
    })

    test("returns every token with its CSS variable and value per mode", async () => {
      const result = await callJson("get_foundations")
      assert.equal(result.token_count, 4)
      assert.deepEqual(
        result.tokens.map((t: Json) => [t.name, t.css_var]),
        [
          ["color/link", "--color-link"],
          ["color/primary", "--color-primary"],
          ["Elevation / 2", "--elevation-2"],
          ["Space/MD", "--space-md-custom"],
        ],
        "sorted by name; a WEB code syntax names the variable",
      )
      const primary = result.tokens.find((t: Json) => t.name === "color/primary")
      assert.deepEqual(primary, {
        name: "color/primary",
        category: "color",
        css_var: "--color-primary",
        collection: "Colors",
        source: "Design System",
        values: { Light: "rgba(37, 99, 235, 1)", Dark: "rgba(96, 165, 250, 1)" },
      })
      const link = result.tokens.find((t: Json) => t.name === "color/link")
      assert.deepEqual(link.values, primary.values, "aliases show the value they resolve to")
      const space = result.tokens.find((t: Json) => t.name === "Space/MD")
      assert.equal(space.number_kind, "spacing")
      assert.deepEqual(space.values, { Default: 16 })
      const shadow = result.tokens.find((t: Json) => t.name === "Elevation / 2")
      assert.equal(shadow.values.default.kind, "shadow", "a token without modes has one default value")
    })

    test("filters by name and by category", async () => {
      const byName = await callJson("get_foundations", { query: "PRIMARY" })
      assert.deepEqual(byName.tokens.map((t: Json) => t.name), ["color/primary"])
      const byCategory = await callJson("get_foundations", { category: "number" })
      assert.deepEqual(byCategory.tokens.map((t: Json) => t.name), ["Space/MD"])
      const both = await callJson("get_foundations", { query: "color/", category: "shadow" })
      assert.equal(both.token_count, 0)
    })
  })

  test("list_frames puts the newest publish first, even after an older version is edited", async () => {
    const project = await create("projects", { owner: designerId, name: "Versions" })
    const helpers = await import(path.join(backendDir, "tests/helpers.mjs"))
    const publish = async () => {
      const form = new FormData()
      form.set("project", project.id)
      form.set("name", "Home")
      form.set("image", new Blob([helpers.PNG], { type: "image/png" }), "home.png")
      const res = await server.api("/api/collections/frames/records", { method: "POST", token, body: form })
      assert.equal(res.status, 200, JSON.stringify(res.body))
      return res.body
    }
    const v1 = await publish()
    const v2 = await publish()
    // Editing v1 makes it the most recently updated row.
    const section = await create("sections", { project: project.id, name: "Archive" })
    const moved = await server.api(`/api/collections/frames/records/${v1.id}`, {
      method: "PATCH",
      token,
      json: { section: section.id },
    })
    assert.equal(moved.status, 200)

    const result = await callJson("list_frames", { project_id: project.id })
    assert.deepEqual(
      result.frames.map((f: Json) => f.id),
      [v2.id, v1.id],
    )
  })
})
