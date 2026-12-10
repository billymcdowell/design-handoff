// Publishes through the plugin's own PocketBase client against a throwaway
// server built from backend/pb_migrations and backend/pb_hooks. Skipped when
// no PocketBase binary is available (see backend/package.json → fetch-pocketbase).
// Single uploads with non-ASCII names are covered in pbClient.integration.test.ts.

import { existsSync } from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, test } from "vitest"
import { resetFigmaStub } from "../test/figmaStub"
import { createFrameRecord, getLatestFrameByName, sendBatch } from "./pbClient"
import { saveServer } from "./server"

const backendDir = path.resolve(__dirname, "../../../backend")
const hasPocketBase = existsSync(process.env.PB_BIN || path.join(backendDir, "pocketbase"))

interface TestServer {
  url: string
  stop(): Promise<void>
  api(p: string, opts?: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }>
  setRateLimits(enabled: boolean): Promise<void>
  createUser(email: string, role: string): Promise<{ token: string; record: { id: string } }>
}

describe.skipIf(!hasPocketBase)("publishing from the plugin", () => {
  let server: TestServer
  let token: string
  let projectId: string
  let png: Uint8Array

  beforeAll(async () => {
    const helpers = await import(/* @vite-ignore */ path.join(backendDir, "tests/helpers.mjs"))
    server = (await helpers.startServer()) as TestServer
    await server.setRateLimits(false)
    const designer = await server.createUser("publish@example.com", "designer")
    token = designer.token
    png = new Uint8Array(helpers.PNG)
    const project = await server.api("/api/collections/projects/records", {
      method: "POST",
      token,
      json: { owner: designer.record.id, name: "Plugin project" },
    })
    projectId = project.body.id as string
    resetFigmaStub()
    await saveServer(server.url)
  })
  afterAll(() => server?.stop())

  async function readFrame(id: string) {
    const res = await server.api(`/api/collections/frames/records/${id}`, { token })
    expect(res.status).toBe(200)
    return res.body
  }

  test("batch uploads with files keep non-ASCII text intact", async () => {
    const results = await sendBatch(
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
      createFrameRecord(
        token,
        { project: projectId, name: "Settings" },
        { bytes: png, fileName: "settings.png", contentType: "image/png" },
      )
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

    const latest = await getLatestFrameByName(token, projectId, "Settings")
    expect(latest?.id).toBe(v2.id)
  })
})
