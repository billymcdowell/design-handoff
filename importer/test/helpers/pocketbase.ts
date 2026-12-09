import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, "../../..")

export function findBinary(): string | null {
  const candidates = [
    process.env.POCKETBASE_BIN,
    join(repoRoot, "backend/pocketbase"),
    "/home/billy/projects/design-handoff/backend/pocketbase",
  ]
  for (const c of candidates) if (c && existsSync(c)) return c
  return null
}

function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer()
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port
      s.close(() => res(port))
    })
    s.on("error", rej)
  })
}

export interface LocalPb {
  url: string
  adminEmail: string
  adminPassword: string
  stop: () => Promise<void>
}

export async function startPocketBase(bin: string): Promise<LocalPb> {
  const dir = mkdtempSync(join(tmpdir(), "pb-writer-test-"))
  const migrations = join(repoRoot, "backend/pb_migrations")
  const hooks = join(repoRoot, "backend/pb_hooks")
  const adminEmail = "admin@example.com"
  const adminPassword = "admin-password-123"
  const up = spawnSync(bin, ["superuser", "upsert", adminEmail, adminPassword, `--dir=${dir}`, `--migrationsDir=${migrations}`], {
    encoding: "utf8",
  })
  if (up.status !== 0) throw new Error(`superuser upsert failed: ${up.stdout}${up.stderr}`)

  const port = await freePort()
  const proc: ChildProcess = spawn(
    bin,
    ["serve", `--http=127.0.0.1:${port}`, `--dir=${dir}`, `--migrationsDir=${migrations}`, `--hooksDir=${hooks}`],
    { stdio: ["ignore", "pipe", "pipe"] },
  )
  let log = ""
  proc.stdout?.on("data", (d) => (log += d))
  proc.stderr?.on("data", (d) => (log += d))
  const url = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 30_000
  for (;;) {
    try {
      const r = await fetch(`${url}/api/health`)
      if (r.ok) break
    } catch {
      /* not up yet */
    }
    if (proc.exitCode !== null) throw new Error(`pocketbase exited early:\n${log}`)
    if (Date.now() > deadline) {
      proc.kill("SIGKILL")
      throw new Error(`pocketbase did not start:\n${log}`)
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  return {
    url,
    adminEmail,
    adminPassword,
    stop: async () => {
      if (proc.exitCode === null) {
        proc.kill("SIGTERM")
        await new Promise((r) => {
          proc.once("exit", r)
          setTimeout(() => {
            proc.kill("SIGKILL")
            r(null)
          }, 3000)
        })
      }
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
