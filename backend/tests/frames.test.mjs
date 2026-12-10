// Frames, layers and project frame counts.

import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { after, before, describe, test } from "node:test"
import { PNG, startServer } from "./helpers.mjs"
import { pngSize, solidPng } from "./png.mjs"

const backendDir = path.resolve(import.meta.dirname, "..")
const PB_BIN = process.env.PB_BIN || path.join(backendDir, "pocketbase")

let server
let designer

before(async () => {
  server = await startServer()
  await server.setRateLimits(false)
  designer = await server.createUser("designer@example.com", "designer")
})
after(async () => {
  await server?.stop()
})

async function create(collection, json) {
  const res = await server.api(`/api/collections/${collection}/records`, {
    method: "POST",
    token: designer.token,
    json,
  })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  return res.body
}

async function createProject(name) {
  return create("projects", { owner: designer.record.id, name })
}

async function createFrame(project, name, { image = PNG, thumbnail, width, height } = {}) {
  const form = new FormData()
  form.set("project", project.id)
  form.set("name", name)
  if (width) form.set("width", String(width))
  if (height) form.set("height", String(height))
  form.set("image", new Blob([image], { type: "image/png" }), "frame.png")
  if (thumbnail) form.set("thumbnail", new Blob([thumbnail], { type: "image/png" }), "thumb.png")
  const res = await server.api("/api/collections/frames/records", {
    method: "POST",
    token: designer.token,
    body: form,
  })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  return res.body
}

async function frameCount(project) {
  const res = await server.api(`/api/collections/projects/records/${project.id}`, { token: designer.token })
  return res.body.frame_count
}

async function deleteFrame(frame) {
  const res = await server.api(`/api/collections/frames/records/${frame.id}`, {
    method: "DELETE",
    token: designer.token,
  })
  assert.equal(res.status, 204)
}

describe("project frame count", () => {
  test("counts each screen once, however many versions it has", async () => {
    const project = await createProject("Marketing site")
    await createFrame(project, "Home")
    await createFrame(project, "Home")
    await createFrame(project, "Home")
    await createFrame(project, "Pricing")
    assert.equal(await frameCount(project), 2)
  })

  test("drops when a screen's last version is deleted", async () => {
    const project = await createProject("Checkout")
    const v1 = await createFrame(project, "Cart")
    const v2 = await createFrame(project, "Cart")
    const payment = await createFrame(project, "Payment")
    assert.equal(await frameCount(project), 2)

    await deleteFrame(v2)
    assert.equal(await frameCount(project), 2, "Cart still has a version")
    await deleteFrame(v1)
    assert.equal(await frameCount(project), 1)
    await deleteFrame(payment)
    assert.equal(await frameCount(project), 0)
  })

  test("only counts the project's own frames", async () => {
    const a = await createProject("App A")
    const b = await createProject("App B")
    await createFrame(a, "Settings")
    await createFrame(b, "Settings")
    await createFrame(b, "Profile")
    assert.equal(await frameCount(a), 1)
    assert.equal(await frameCount(b), 2)
  })

  test("the upgrade migration recounts projects saved with the old count", async () => {
    const project = await createProject("Old count")
    await createFrame(project, "Login")
    await createFrame(project, "Login")
    await createFrame(project, "Sign up")
    // Before the fix the plugin's per-version bumps left counts like this.
    const stale = await server.api(`/api/collections/projects/records/${project.id}`, {
      method: "PATCH",
      token: designer.token,
      json: { frame_count: 7 },
    })
    assert.equal(stale.status, 200)
    assert.equal(await frameCount(project), 7)

    // Run the migration again, as an upgrade from an older release would.
    const dataDir = path.join(server.dir, "pb_data")
    const db = new DatabaseSync(path.join(dataDir, "data.db"))
    db.prepare("DELETE FROM _migrations WHERE file = ?").run("1786382700_recount_project_frames.js")
    db.close()
    execFileSync(
      PB_BIN,
      [
        "migrate",
        "up",
        `--dir=${dataDir}`,
        `--migrationsDir=${path.join(backendDir, "pb_migrations")}`,
        `--hooksDir=${path.join(backendDir, "pb_hooks")}`,
      ],
      { stdio: "pipe" },
    )
    assert.equal(await frameCount(project), 2)
  })
})

describe("layers", () => {
  test("accept Figma slot layers", async () => {
    const project = await createProject("Slots")
    const frame = await createFrame(project, "Card")
    const slot = await create("layers", {
      frame: frame.id,
      name: "Content slot",
      type: "SLOT",
      x: 0,
      y: 0,
      width: 100,
      height: 50,
    })
    assert.equal(slot.type, "SLOT")

    const unknown = await server.api("/api/collections/layers/records", {
      method: "POST",
      token: designer.token,
      json: { frame: frame.id, name: "Nope", type: "NOT_A_NODE" },
    })
    assert.equal(unknown.status, 400, "the type is still checked")
  })

  test("a big frame's layer specs load in one query filtered by frame", async () => {
    const project = await createProject("Big screen")
    const frame = await createFrame(project, "Dashboard")
    const LAYERS = 150
    for (let i = 0; i < LAYERS; i++) {
      const layer = await create("layers", {
        frame: frame.id,
        name: `Layer ${i}`,
        type: "FRAME",
        x: 0,
        y: i * 10,
        width: 100,
        height: 10,
      })
      await create("layer_details", {
        layer: layer.id,
        layout: { padding: { top: 4, right: 8, bottom: 4, left: 8 } },
        styles: {},
        code: {},
      })
    }
    // The query the frame viewer makes for padding overlays and components.
    const filter = encodeURIComponent(`layer.frame = "${frame.id}"`)
    const res = await server.api(
      `/api/collections/layer_details/records?perPage=500&filter=${filter}&fields=layer,layout,component`,
      { token: designer.token },
    )
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.equal(res.body.items.length, LAYERS)
    assert.deepEqual(res.body.items[0].layout.padding, { top: 4, right: 8, bottom: 4, left: 8 })
  })
})

describe("frame previews", () => {
  test("cards can request an 800px-wide preview of the image and thumbnail", async () => {
    const project = await createProject("Previews")
    const big = solidPng(1600, 1000)
    const frame = await createFrame(project, "Landing", {
      image: big,
      thumbnail: big,
      width: 1600,
      height: 1000,
    })

    for (const field of ["image", "thumbnail"]) {
      const file = `/api/files/frames/${frame.id}/${frame[field]}`
      const preview = await fetch(`${server.url}${file}?thumb=800x0`)
      assert.equal(preview.status, 200)
      assert.deepEqual(pngSize(await preview.arrayBuffer()), { width: 800, height: 500 }, field)

      // The viewer still gets the full export.
      const full = await fetch(`${server.url}${file}`)
      assert.deepEqual(pngSize(await full.arrayBuffer()), { width: 1600, height: 1000 }, field)
    }
  })
})
