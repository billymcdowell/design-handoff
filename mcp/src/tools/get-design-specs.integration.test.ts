// Runs the MCP tools against a throwaway server built from backend/
// pb_migrations and pb_hooks, with private files on. Skipped when no
// PocketBase binary is available (see backend/package.json → fetch-pocketbase).

import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import path from "node:path"
import { after, before, describe, test } from "node:test"
import { fileURLToPath } from "node:url"
import { resetPb } from "../pb.js"
import { getDesignSpecs } from "./get-design-specs.js"
import { getLayerSpecs } from "./get-layer-specs.js"

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../backend")
const hasPocketBase = existsSync(process.env.PB_BIN || path.join(backendDir, "pocketbase"))

type Json = Record<string, unknown>
type Server = {
  url: string
  stop(): Promise<void>
  api(p: string, opts?: Json): Promise<{ status: number; body: Json & { id: string } }>
  setRateLimits(enabled: boolean): Promise<void>
  createUser(email: string, role: string): Promise<{ token: string; record: Json & { id: string } }>
}

describe("MCP tools against PocketBase", { skip: !hasPocketBase }, () => {
  let server: Server
  let token: string
  let frameId: string
  let buttonId: string
  const LAYERS = 130

  const create = async (collection: string, json: Json) => {
    const res = await server.api(`/api/collections/${collection}/records`, { method: "POST", token, json })
    if (res.status !== 200) throw new Error(`${collection}: ${JSON.stringify(res.body)}`)
    return res.body
  }

  before(async () => {
    const helpers = await import(path.join(backendDir, "tests/helpers.mjs"))
    server = await helpers.startServer({ env: { DH_PRIVATE_FILES: "true" } })
    await server.setRateLimits(false)
    const designer = await server.createUser("mcp@example.com", "designer")
    token = designer.token
    const project = await create("projects", { owner: designer.record.id, name: "MCP project" })
    const form = new FormData()
    form.set("project", project.id)
    form.set("name", "Checkout")
    form.set("width", "400")
    form.set("height", "300")
    form.set("image", new Blob([helpers.PNG], { type: "image/png" }), "checkout.png")
    const frame = await server.api("/api/collections/frames/records", { method: "POST", token, body: form })
    frameId = frame.body.id
    const root = await create("layers", { frame: frameId, name: "Root", type: "FRAME", x: 0, y: 0, width: 400, height: 300, sort_order: 0 })
    const button = await create("layers", { frame: frameId, parent: root.id, name: "Pay", type: "INSTANCE", x: 20, y: 240, width: 360, height: 44, sort_order: 1 })
    buttonId = button.id
    await create("layer_details", {
      layer: button.id,
      layout: { padding: { top: 12, right: 16, bottom: 12, left: 16 } },
      styles: { backgroundColor: "#3366ff", backgroundColorToken: { id: "v", name: "Brand/Primary" }, opacity: 1 },
      code: { css: ".pay {}", tailwind: "px-4", react: "{}" },
      component: { kind: "INSTANCE", name: "Button", mainComponentKey: "k", mainComponentId: "1:2" },
    })
    // More layers than an OR filter of ids could hold.
    for (let i = 0; i < LAYERS - 2; i++) {
      const l = await create("layers", { frame: frameId, parent: root.id, name: `Dot ${i}`, type: "ELLIPSE", x: i, y: 0, width: 1, height: 1, sort_order: 10 + i })
      await create("layer_details", { layer: l.id, styles: { opacity: 0.5 } })
    }
    process.env.DESIGN_HANDOFF_URL = server.url
    process.env.DESIGN_HANDOFF_TOKEN = token
    resetPb()
  })

  after(async () => {
    await server?.stop()
  })

  test("returns a compact tree with every layer's specs, and the image", async () => {
    const { specs, image } = await getDesignSpecs({ url: `${server.url}/frame/${frameId}` })
    assert.equal(specs.frame.name, "Checkout")
    assert.deepEqual(specs.frame.project, { id: (specs.frame.project as Json).id, name: "MCP project" })
    assert.equal(specs.layer_count, LAYERS)
    assert.equal(specs.layers.length, 1)
    const [root] = specs.layers
    assert.equal(root.children?.length, LAYERS - 1)
    assert.deepEqual(root.children?.[0], {
      id: buttonId,
      name: "Pay",
      type: "INSTANCE",
      x: 20,
      y: 240,
      width: 360,
      height: 44,
      layout: { padding: "12 16" },
      styles: { backgroundColor: "#3366ff", backgroundColorToken: "Brand/Primary" },
      component: { kind: "INSTANCE", name: "Button" },
    })
    assert.deepEqual(root.children?.at(-1)?.styles, { opacity: 0.5 })

    assert.ok(image, "image is attached")
    assert.equal(image.mimeType, "image/png")
    assert.ok(Buffer.from(image.data, "base64").subarray(1, 4).equals(Buffer.from("PNG")))
  })

  test("code is opt-in for a frame and included for one layer", async () => {
    const { specs, image } = await getDesignSpecs({
      frame_id: frameId,
      include_code: true,
      code_formats: ["css"],
      include_image: false,
    })
    assert.equal(image, null)
    assert.deepEqual(specs.layers[0].children?.[0].code, { css: ".pay {}" })

    const { layer } = await getLayerSpecs({ layer_id: buttonId })
    assert.deepEqual(layer.code, { css: ".pay {}", tailwind: "px-4", react: "{}" })
    assert.equal(layer.frame, frameId)
  })
})
