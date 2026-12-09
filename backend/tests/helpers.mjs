// Starts a throwaway PocketBase with this repo's migrations and hooks, for the
// API rule tests. Set PB_BIN to use a binary other than backend/pocketbase
// (`npm run fetch-pocketbase` downloads the version the Dockerfile pins).

import { execFileSync, spawn } from "node:child_process"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import net from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"

const backendDir = path.resolve(import.meta.dirname, "..")
const PB_BIN = process.env.PB_BIN || path.join(backendDir, "pocketbase")

export const ADMIN = { email: "admin@example.com", password: "admin-pass-123456" }
export const PASSWORD = "user-pass-123456"

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on("error", reject)
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

/**
 * @param {{ env?: Record<string, string> }} [options]
 */
export async function startServer(options = {}) {
  if (!existsSync(PB_BIN)) {
    throw new Error(`PocketBase binary not found at ${PB_BIN}. Run \`npm run fetch-pocketbase\` in backend/ or set PB_BIN.`)
  }
  const dir = mkdtempSync(path.join(tmpdir(), "dh-api-test-"))
  const common = [
    `--dir=${path.join(dir, "pb_data")}`,
    `--migrationsDir=${path.join(backendDir, "pb_migrations")}`,
    `--hooksDir=${path.join(backendDir, "pb_hooks")}`,
  ]
  const env = { ...process.env, ...options.env }
  execFileSync(PB_BIN, ["migrate", "up", ...common], { env, stdio: "pipe" })
  execFileSync(PB_BIN, ["superuser", "upsert", ADMIN.email, ADMIN.password, ...common], { env, stdio: "pipe" })

  const port = await freePort()
  const url = `http://127.0.0.1:${port}`
  const child = spawn(PB_BIN, ["serve", `--http=127.0.0.1:${port}`, `--publicDir=${path.join(dir, "pb_public")}`, ...common], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  })
  let output = ""
  child.stdout.on("data", (d) => (output += d))
  child.stderr.on("data", (d) => (output += d))

  const deadline = Date.now() + 15000
  for (;;) {
    try {
      const res = await fetch(`${url}/api/health`)
      if (res.ok) break
    } catch {
      /* not up yet */
    }
    if (child.exitCode !== null || Date.now() > deadline) {
      child.kill()
      throw new Error(`PocketBase did not start:\n${output}`)
    }
    await new Promise((r) => setTimeout(r, 100))
  }

  const server = {
    url,
    dir,
    output: () => output,
    async stop() {
      child.kill()
      await new Promise((r) => child.once("exit", r))
      rmSync(dir, { recursive: true, force: true })
    },
    /**
     * @param {string} p
     * @param {{ method?: string, json?: unknown, body?: BodyInit, headers?: Record<string, string>, token?: string }} [opts]
     */
    async api(p, opts = {}) {
      const headers = { ...opts.headers }
      if (opts.token) headers.Authorization = opts.token
      let body = opts.body
      if (opts.json !== undefined) {
        headers["Content-Type"] = "application/json"
        body = JSON.stringify(opts.json)
      }
      const res = await fetch(url + p, { method: opts.method || "GET", headers, body })
      const text = await res.text()
      let data = text
      try {
        data = JSON.parse(text)
      } catch {
        /* not JSON */
      }
      return { status: res.status, body: data, headers: res.headers }
    },
    async adminToken() {
      const res = await server.api("/api/collections/_superusers/auth-with-password", {
        method: "POST",
        json: { identity: ADMIN.email, password: ADMIN.password },
      })
      if (res.status !== 200) throw new Error(`admin login failed: ${JSON.stringify(res.body)}`)
      return res.body.token
    },
    /** Creates a user as the superuser and signs in as them. */
    async createUser(email, role, extra = {}) {
      const admin = await server.adminToken()
      const created = await server.api("/api/collections/users/records", {
        method: "POST",
        token: admin,
        json: { email, password: PASSWORD, passwordConfirm: PASSWORD, role, name: email.split("@")[0], ...extra },
      })
      if (created.status !== 200) throw new Error(`create ${email} failed: ${JSON.stringify(created.body)}`)
      const auth = await server.api("/api/collections/users/auth-with-password", {
        method: "POST",
        json: { identity: email, password: PASSWORD },
      })
      if (auth.status !== 200) throw new Error(`login ${email} failed: ${JSON.stringify(auth.body)}`)
      return { token: auth.body.token, record: auth.body.record }
    },
    /** Rate limits are on by default; most tests turn them off to stay deterministic. */
    async setRateLimits(enabled) {
      const admin = await server.adminToken()
      const res = await server.api("/api/settings", { method: "PATCH", token: admin, json: { rateLimits: { enabled } } })
      if (res.status !== 200) throw new Error(`settings update failed: ${JSON.stringify(res.body)}`)
    },
  }
  return server
}

/** 1×1 PNG for file upload tests. */
export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
)
