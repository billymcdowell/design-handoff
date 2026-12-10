import { execFileSync } from "node:child_process"
import path from "node:path"
import { ADMIN, startServer } from "../backend/tests/helpers.mjs"

const root = path.resolve(import.meta.dirname, "..")

/**
 * Builds the web app and starts a throwaway PocketBase with this repo's
 * migrations and hooks. PocketBase's static route serves the build from
 * backend/pb_public, as in production, so the build goes there.
 * Set E2E_SKIP_BUILD=1 to reuse the last build.
 */
export default async function globalSetup() {
  if (!process.env.E2E_SKIP_BUILD) {
    execFileSync("npx", ["vite", "build", "--logLevel", "warn"], {
      cwd: path.join(root, "frontend"),
      stdio: "inherit",
    })
  }

  const server = await startServer()
  await server.setRateLimits(false)

  // Workers read these; see support/fixtures.ts.
  process.env.E2E_URL = server.url
  process.env.E2E_ADMIN_EMAIL = ADMIN.email
  process.env.E2E_ADMIN_PASSWORD = ADMIN.password

  return async () => {
    await server.stop()
  }
}
