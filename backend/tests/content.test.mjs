import assert from "node:assert/strict"
import { after, before, describe, test } from "node:test"
import { PNG, startServer } from "./helpers.mjs"

let server
let designer
let dev
let project

async function createFrame(name, token = designer.token) {
  const form = new FormData()
  form.set("project", project.id)
  form.set("name", name)
  form.set("image", new Blob([PNG], { type: "image/png" }), "frame.png")
  const res = await server.api("/api/collections/frames/records", { method: "POST", token, body: form })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  return res.body
}

before(async () => {
  server = await startServer()
  await server.setRateLimits(false)
  designer = await server.createUser("designer@example.com", "designer")
  dev = await server.createUser("dev@example.com", "developer")
  const res = await server.api("/api/collections/projects/records", {
    method: "POST",
    token: designer.token,
    json: { owner: designer.record.id, name: "Content" },
  })
  project = res.body
})
after(() => server?.stop())

describe("info", () => {
  test("identifies the server without signing in", async () => {
    const res = await server.api("/api/design-handoff/info")
    assert.equal(res.status, 200)
    assert.deepEqual(res.body, { name: "design-handoff", privateFiles: false })
  })
})

describe("frames", () => {
  test("project frame_count counts screens, not versions, and drops on delete", async () => {
    const a1 = await createFrame("Home")
    await createFrame("Home")
    const b = await createFrame("Écran d’accueil – 🏠")
    let p = await server.api(`/api/collections/projects/records/${project.id}`, { token: designer.token })
    assert.equal(p.body.frame_count, 2)

    await server.api(`/api/collections/frames/records/${b.id}`, { method: "DELETE", token: designer.token })
    await server.api(`/api/collections/frames/records/${a1.id}`, { method: "DELETE", token: designer.token })
    p = await server.api(`/api/collections/projects/records/${project.id}`, { token: designer.token })
    assert.equal(p.body.frame_count, 1)
  })

  test("images are public by default", async () => {
    const frame = await createFrame("Public image")
    const res = await fetch(`${server.url}/api/files/${frame.collectionId}/${frame.id}/${frame.image}`)
    assert.equal(res.status, 200)
  })

  test("layers accept any Figma node type, including new ones", async () => {
    const frame = await createFrame("Layers")
    for (const type of ["FRAME", "SLOT", "SOME_FUTURE_TYPE"]) {
      const res = await server.api("/api/collections/layers/records", {
        method: "POST",
        token: designer.token,
        json: { frame: frame.id, name: type, type },
      })
      assert.equal(res.status, 200, JSON.stringify(res.body))
      assert.equal(res.body.type, type)
    }
  })

  test("layer specs for a big frame load in one filtered query", async () => {
    const frame = await createFrame("Big")
    const requests = []
    for (let i = 0; i < 150; i++) {
      requests.push({
        method: "POST",
        url: "/api/collections/layers/records",
        body: { id: `layer${String(i).padStart(10, "0")}`, frame: frame.id, name: `L${i}`, type: "FRAME" },
      })
    }
    for (let i = 0; i < requests.length; i += 50) {
      const res = await server.api("/api/batch", { method: "POST", token: designer.token, json: { requests: requests.slice(i, i + 50) } })
      assert.equal(res.status, 200, JSON.stringify(res.body))
    }
    const details = requests.map((r) => ({
      method: "POST",
      url: "/api/collections/layer_details/records",
      body: { layer: r.body.id, layout: { padding: { top: 1 } } },
    }))
    for (let i = 0; i < details.length; i += 50) {
      await server.api("/api/batch", { method: "POST", token: designer.token, json: { requests: details.slice(i, i + 50) } })
    }
    const filter = encodeURIComponent(`layer.frame = "${frame.id}"`)
    const res = await server.api(`/api/collections/layer_details/records?perPage=500&fields=layer,layout&filter=${filter}`, {
      token: dev.token,
    })
    assert.equal(res.status, 200)
    assert.equal(res.body.totalItems, 150)
  })
})

describe("shared rows", () => {
  const sharedRows = [
    ["foundations", { slug: "default", data: { version: 2 }, variables_count: 0, styles_count: 0 }, "variables_count"],
    ["component_libraries", { slug: "default", data: { version: 1, sources: {}, history: [] }, components_count: 0 }, "components_count"],
  ]
  for (const [collection, row, counter] of sharedRows) {
    test(`a stale ${collection} write gets 409, a fresh one succeeds`, async () => {
      const created = await server.api(`/api/collections/${collection}/records`, {
        method: "POST",
        token: designer.token,
        json: row,
      })
      assert.equal(created.status, 200, JSON.stringify(created.body))
      assert.ok(created.body.updated, "rows need an updated time for the check")
      const first = await server.api(`/api/collections/${collection}/records/${created.body.id}`, {
        method: "PATCH",
        token: designer.token,
        json: { [counter]: 1, expected_updated: created.body.updated },
      })
      assert.equal(first.status, 200, JSON.stringify(first.body))
      const stale = await server.api(`/api/collections/${collection}/records/${created.body.id}`, {
        method: "PATCH",
        token: designer.token,
        json: { [counter]: 2, expected_updated: created.body.updated },
      })
      assert.equal(stale.status, 409)
    })
  }
})

describe("tokens", () => {
  test("an MCP token works, and revoking signs out every token", async () => {
    const user = await server.createUser("mcp@example.com", "developer")
    const guest = await server.api("/api/design-handoff/mcp-token", { method: "POST", json: {} })
    assert.equal(guest.status, 401)

    const minted = await server.api("/api/design-handoff/mcp-token", { method: "POST", token: user.token, json: { days: 30 } })
    assert.equal(minted.status, 200, JSON.stringify(minted.body))
    const days = (Date.parse(minted.body.expires) - Date.now()) / 86_400_000
    assert.ok(days > 29 && days <= 30)

    const list = await server.api("/api/collections/projects/records", { token: minted.body.token })
    assert.equal(list.status, 200)
    assert.ok(list.body.totalItems >= 1)

    const revoked = await server.api("/api/design-handoff/revoke-tokens", { method: "POST", token: user.token })
    assert.equal(revoked.status, 200)
    const after = await server.api("/api/collections/users/auth-refresh", { method: "POST", token: minted.body.token })
    assert.equal(after.status, 401)
    const fresh = await server.api("/api/collections/users/auth-refresh", { method: "POST", token: revoked.body.token })
    assert.equal(fresh.status, 200)
  })
})

describe("setup", () => {
  test("designers see the server setup, developers don't", async () => {
    const designer = await server.createUser("setup-designer@example.com", "designer")
    const developer = await server.createUser("setup-developer@example.com", "developer")
    const res = await server.api("/api/design-handoff/setup", { token: designer.token })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.equal(res.body.password, true)
    assert.equal(res.body.microsoft, false)
    assert.equal(res.body.smtp, false)
    assert.equal(res.body.privateFiles, false)
    assert.equal(res.body.superusers, 1)
    assert.equal(typeof res.body.appUrl, "string")
    assert.equal((await server.api("/api/design-handoff/setup", { token: developer.token })).status, 403)
    assert.equal((await server.api("/api/design-handoff/setup")).status, 401)
  })
})
