// Runs the web app's API client against a throwaway server built from
// backend/pb_migrations and backend/pb_hooks. Skipped when no PocketBase
// binary is available (see backend/package.json → fetch-pocketbase).

import { existsSync } from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, test } from "vitest"
import { pb } from "@/lib/pocketbase"
import type { ComponentLibrary } from "@/lib/types"
import {
  findComponentUsages,
  getSharedComponentLibrary,
  listLibraryComponentsByKeys,
  removeComponentLibrarySource,
} from "./index"

const backendDir = path.resolve(__dirname, "../../../../backend")
const hasPocketBase = existsSync(process.env.PB_BIN || path.join(backendDir, "pocketbase"))

type Json = Record<string, unknown>
interface TestServer {
  url: string
  stop(): Promise<void>
  api(p: string, opts?: Json): Promise<{ status: number; body: Json }>
  setRateLimits(enabled: boolean): Promise<void>
  createUser(email: string, role: string): Promise<{ token: string; record: Json & { id: string } }>
}

describe.skipIf(!hasPocketBase)("web API client against PocketBase", () => {
  let server: TestServer
  let token: string
  let userId: string

  async function create(collection: string, json: Json): Promise<Json & { id: string }> {
    const res = await server.api(`/api/collections/${collection}/records`, {
      method: "POST",
      token,
      json,
    })
    if (res.status !== 200) throw new Error(`${collection}: ${JSON.stringify(res.body)}`)
    return res.body as Json & { id: string }
  }

  beforeAll(async () => {
    const helpers = await import(/* @vite-ignore */ path.join(backendDir, "tests/helpers.mjs"))
    server = (await helpers.startServer()) as TestServer
    await server.setRateLimits(false)
    const designer = await server.createUser("web-api@example.com", "designer")
    token = designer.token
    userId = designer.record.id
    pb.baseURL = server.url
    pb.authStore.save(designer.token, designer.record as never)
  })
  afterAll(() => server?.stop())

  test("component usages only count the latest version of each screen", async () => {
    const project = await create("projects", { owner: userId, name: "Usages" })
    const v1 = await create("frames", { project: project.id, name: "Home" })
    const oldLayer = await create("layers", { frame: v1.id, name: "Old button", type: "INSTANCE" })
    await create("layer_details", { layer: oldLayer.id, component: { mainComponentKey: "btn" } })
    await new Promise((r) => setTimeout(r, 10))
    const v2 = await create("frames", { project: project.id, name: "Home" })
    const newLayer = await create("layers", { frame: v2.id, name: "New button", type: "INSTANCE" })
    await create("layer_details", {
      layer: newLayer.id,
      component: { componentSetKey: "btn", variantProperties: { size: "lg" } },
    })

    const usages = await findComponentUsages("btn")
    expect(usages).toEqual([
      {
        layerId: newLayer.id,
        layerName: "New button",
        frameId: v2.id,
        frameName: "Home",
        pageName: "",
        projectId: project.id,
        projectName: "Usages",
        variantProperties: { size: "lg" },
      },
    ])
  })

  test("removing a file from the catalogue keeps a change saved in between", async () => {
    const source = (fileKey: string, componentKeys: string[]) => ({
      fileKey,
      fileName: fileKey,
      updatedAt: new Date().toISOString(),
      componentKeys,
    })
    await create("component_libraries", {
      slug: "default",
      data: { version: 1, sources: { A: source("A", ["a1", "a2"]), B: source("B", ["b1"]) }, history: [] },
      components_count: 3,
    })
    for (const [key, file] of [["a1", "A"], ["a2", "A"], ["b1", "B"]]) {
      await create("library_components", { key, name: key, kind: "COMPONENT", file_key: file, file_name: file })
    }
    const stale = (await getSharedComponentLibrary()) as ComponentLibrary

    // The plugin syncs file C after the page loaded.
    const patched = await server.api(`/api/collections/component_libraries/records/${stale.id}`, {
      method: "PATCH",
      token,
      json: {
        data: { ...stale.data, sources: { ...stale.data.sources, C: source("C", []) } },
      },
    })
    expect(patched.status).toBe(200)

    const saved = await removeComponentLibrarySource(stale, "A")
    expect(Object.keys(saved.data.sources).sort()).toEqual(["B", "C"])
    expect(saved.components_count).toBe(1)
    expect((await listLibraryComponentsByKeys(["a1", "a2", "b1"])).map((c) => c.key)).toEqual(["b1"])
  })
})
