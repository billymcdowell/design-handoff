// Publishes through the plugin's own PocketBase client against a throwaway
// server built from backend/pb_migrations and backend/pb_hooks. Skipped when
// no PocketBase binary is available (see backend/package.json → fetch-pocketbase).

import { existsSync } from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest"

const backendDir = path.resolve(__dirname, "../../../backend")
const hasPocketBase = existsSync(process.env.PB_BIN || path.join(backendDir, "pocketbase"))

interface TestServer {
  url: string
  stop(): Promise<void>
  api(p: string, opts?: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }>
  setRateLimits(enabled: boolean): Promise<void>
  createUser(email: string, role: string): Promise<{ token: string; record: { id: string } }>
}

type PbClient = typeof import("./pbClient")

/** Names Figma files really use: accents, a curly apostrophe, an en dash and an emoji. */
const NAME = "Écran d’accueil – v2 🚀"
const PAGE = "Paiement · Étape 1"

describe.skipIf(!hasPocketBase)("publishing from the plugin", () => {
  let server: TestServer
  let token: string
  let projectId: string
  let png: Uint8Array
  let pb: PbClient

  beforeAll(async () => {
    const helpers = await import(/* @vite-ignore */ path.join(backendDir, "tests/helpers.mjs"))
    server = (await helpers.startServer()) as TestServer
    await server.setRateLimits(false)
    const designer = await server.createUser("plugin@example.com", "designer")
    token = designer.token
    png = new Uint8Array(helpers.PNG)
    const project = await server.api("/api/collections/projects/records", {
      method: "POST",
      token,
      json: { owner: designer.record.id, name: "Plugin project" },
    })
    projectId = project.body.id as string
    // API_BASE is read from VITE_API_URL when pbClient loads.
    vi.stubEnv("VITE_API_URL", server.url)
    pb = await import("./pbClient")
  })
  afterAll(async () => {
    vi.unstubAllEnvs()
    await server?.stop()
  })

  async function readFrame(id: string) {
    const res = await server.api(`/api/collections/frames/records/${id}`, { token })
    expect(res.status).toBe(200)
    return res.body
  }

  test("frame names beyond ASCII arrive intact with the image", async () => {
    const created = await pb.createFrameRecord(
      token,
      { project: projectId, name: NAME, page_name: PAGE, width: 1, height: 1 },
      { bytes: png, fileName: "frame.png" },
    )
    const stored = await readFrame(created.id as string)
    expect(stored.name).toBe(NAME)
    expect(stored.page_name).toBe(PAGE)
    expect(stored.image).toMatch(/\.png$/)

    // The next publish finds this screen by name, so versions stay together.
    const latest = await pb.getLatestFrameByName(token, projectId, NAME)
    expect(latest?.id).toBe(created.id)
  })

  test("batch uploads with files keep non-ASCII text intact", async () => {
    const results = await pb.sendBatch(
      token,
      [{ method: "POST", url: "/api/collections/frames/records", body: { project: projectId, name: "Résumé ✓" } }],
      [{ requestIndex: 0, fieldName: "image", fileName: "résumé.png", contentType: "image/png", bytes: png }],
    )
    expect(results[0].status).toBe(200)
    const stored = await readFrame((results[0].body as { id: string }).id)
    expect(stored.name).toBe("Résumé ✓")
    expect(stored.image).toMatch(/\.png$/)
  })

  test("the latest version is the newest publish, even after an older one is edited", async () => {
    const publish = () =>
      pb.createFrameRecord(token, { project: projectId, name: "Settings" }, { bytes: png, fileName: "settings.png" })
    const v1 = await publish()
    const v2 = await publish()
    // Moving v1 to a section makes it the most recently updated version.
    const section = await server.api("/api/collections/sections/records", {
      method: "POST",
      token,
      json: { project: projectId, name: "Old" },
    })
    const moved = await server.api(`/api/collections/frames/records/${v1.id}`, {
      method: "PATCH",
      token,
      json: { section: section.body.id },
    })
    expect(moved.status).toBe(200)

    const latest = await pb.getLatestFrameByName(token, projectId, "Settings")
    expect(latest?.id).toBe(v2.id)
  })
})
