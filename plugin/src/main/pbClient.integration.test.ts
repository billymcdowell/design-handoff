// Runs the plugin's PocketBase client against a throwaway server built from
// backend/pb_migrations and backend/pb_hooks. Skipped when no PocketBase
// binary is available (see backend/package.json → fetch-pocketbase).

import { existsSync } from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, test } from "vitest"
import { opened, resetFigmaStub } from "../test/figmaStub"
import {
  authWithPassword,
  ConflictError,
  createFrameRecord,
  findSharedFoundationRecord,
  getLatestFrameByName,
  saveSharedFoundationRecord,
  startSignInSession,
  validateAuthToken,
  waitForSignIn,
} from "./pbClient"
import { checkServer, saveServer } from "./server"

const backendDir = path.resolve(__dirname, "../../../backend")
const hasPocketBase = existsSync(process.env.PB_BIN || path.join(backendDir, "pocketbase"))

interface TestServer {
  url: string
  stop(): Promise<void>
  api(p: string, opts?: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }>
  setRateLimits(enabled: boolean): Promise<void>
  createUser(email: string, role: string): Promise<{ token: string; record: { id: string } }>
}

describe.skipIf(!hasPocketBase)("plugin client against PocketBase", () => {
  let server: TestServer
  let designer: { token: string; record: { id: string } }
  const PASSWORD = "user-pass-123456"

  beforeAll(async () => {
    const helpers = await import(/* @vite-ignore */ path.join(backendDir, "tests/helpers.mjs"))
    server = (await helpers.startServer()) as TestServer
    await server.setRateLimits(false)
    designer = await server.createUser("plugin@example.com", "designer")
    resetFigmaStub()
  })
  afterAll(() => server?.stop())

  test("checks the server and signs in with a password", async () => {
    const check = await checkServer(server.url)
    expect(check).toEqual({ ok: true, info: { url: server.url, microsoft: false, password: true } })
    await saveServer(server.url)

    const bad = await authWithPassword("plugin@example.com", "wrong-password")
    expect(bad.ok).toBe(false)
    const good = await authWithPassword("plugin@example.com", PASSWORD)
    expect(good).toMatchObject({ ok: true, role: "designer", canPublish: true })
  })

  test("rejects a server that isn't Design Handoff", async () => {
    const check = await checkServer("http://127.0.0.1:9")
    expect(check.ok).toBe(false)
  })

  test("signs in through the browser relay", async () => {
    const secret = "s".repeat(16) + Math.random().toString(36).repeat(4)
    const started = await startSignInSession(secret)
    if (!started.ok) throw new Error(started.error)
    expect(started.url).toBe(`${server.url}/oauth/start?session=${started.id}`)

    const signal = { cancelled: false }
    const waiting = waitForSignIn(started.id, secret, signal)
    // What the web page does after the person checks the code.
    const shown = await server.api(`/api/plugin-auth/sessions/${started.id}`)
    expect(shown.body.code).toBe(started.code)
    await server.api(`/api/plugin-auth/sessions/${started.id}/complete`, { method: "POST", token: designer.token })

    const result = await waiting
    expect(result).toMatchObject({ ok: true, userId: designer.record.id, canPublish: true })
    if (result.ok) expect((await validateAuthToken(result.token)).ok).toBe(true)
    expect(opened).toEqual([])
  })

  test("uploads non-ASCII frame names intact and finds the latest version", async () => {
    const project = await server.api("/api/collections/projects/records", {
      method: "POST",
      token: designer.token,
      json: { owner: designer.record.id, name: "Plugin" },
    })
    const png = Uint8Array.from(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        "base64",
      ),
    )
    const name = "Écran d’accueil – 🏠 ホーム"
    const first = await createFrameRecord(
      designer.token,
      { project: String(project.body.id), name },
      { bytes: png, fileName: "a.png", contentType: "image/png" },
    )
    expect(first.name).toBe(name)
    const second = await createFrameRecord(designer.token, { project: String(project.body.id), name })
    const latest = await getLatestFrameByName(designer.token, String(project.body.id), name)
    expect(latest?.id).toBe(second.id)
  })

  test("a stale foundations save throws ConflictError", async () => {
    const fields = { data: { version: 2 }, variables_count: 0, styles_count: 0 }
    await saveSharedFoundationRecord(designer.token, null, fields)
    const read = await findSharedFoundationRecord(designer.token)
    await saveSharedFoundationRecord(designer.token, read, { ...fields, variables_count: 1 })
    await expect(saveSharedFoundationRecord(designer.token, read, { ...fields, variables_count: 2 })).rejects.toBeInstanceOf(
      ConflictError,
    )
    // A concurrent first save trips the unique slug and also reports a conflict.
    await expect(saveSharedFoundationRecord(designer.token, null, fields)).rejects.toBeInstanceOf(ConflictError)
  })
})
