import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { ZDesignTokens, ZProject, ZProjectExport, ZScreenVersion } from "../../src/zeplin/types.js"

const here = dirname(fileURLToPath(import.meta.url))

export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
)

export interface FakeZeplin {
  /** Base URL to use as ZEPLIN_API_URL. */
  apiUrl: string
  token: string
  project: ZProject
  data: ZProjectExport
  tokens: ZDesignTokens
  /** Number of image downloads served. */
  imageRequests: () => number
  stop: () => Promise<void>
}

export async function startFakeZeplin(token = "test-zeplin-token"): Promise<FakeZeplin> {
  const data = JSON.parse(readFileSync(join(here, "../fixtures/project-export.json"), "utf8")) as ZProjectExport
  const tokens = JSON.parse(readFileSync(join(here, "../fixtures/design-tokens.json"), "utf8")) as ZDesignTokens
  let images = 0
  let origin = ""

  // Rewrite image URLs to point at this server.
  const versions = new Map<string, ZScreenVersion>()
  for (const s of data.screens) {
    for (const v of s.versions) {
      v.image_url = `${origin}/img/${v.id}.png`
      versions.set(`${s.screen.id}/${v.id}`, v)
    }
  }

  const json = (res: ServerResponse, body: unknown, status = 200) => {
    res.writeHead(status, { "content-type": "application/json" })
    res.end(JSON.stringify(body))
  }
  const page = <T>(items: T[], q: URLSearchParams): T[] => {
    const limit = Math.min(Number(q.get("limit") ?? 30), 100)
    const offset = Number(q.get("offset") ?? 0)
    return items.slice(offset, offset + limit)
  }

  const handler = (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://x")
    const path = url.pathname
    if (path.startsWith("/img/")) {
      images++
      res.writeHead(200, { "content-type": "image/png" })
      return res.end(PNG)
    }
    if (req.headers.authorization !== `Bearer ${token}`) return json(res, { message: "Unauthorized" }, 401)
    const p = data.project.id
    const q = url.searchParams
    let m: RegExpMatchArray | null
    if (path === "/v1/projects") return json(res, page([data.project], q))
    if (path === `/v1/projects/${p}`) return json(res, data.project)
    if (path === `/v1/projects/${p}/screen_sections`) return json(res, page(data.sections, q))
    if (path === `/v1/projects/${p}/screens`) return json(res, page(data.screens.map((s) => s.screen), q))
    if (path === `/v1/projects/${p}/design_tokens`) return json(res, tokens)
    if ((m = path.match(new RegExp(`^/v1/projects/${p}/screens/([^/]+)/versions$`)))) {
      const s = data.screens.find((x) => x.screen.id === m![1])
      if (!s) return json(res, { message: "not found" }, 404)
      return json(res, page(s.versions.map(({ layers: _l, ...summary }) => summary), q))
    }
    if ((m = path.match(new RegExp(`^/v1/projects/${p}/screens/([^/]+)/versions/([^/]+)$`)))) {
      const s = data.screens.find((x) => x.screen.id === m![1])
      if (!s) return json(res, { message: "not found" }, 404)
      const v =
        m[2] === "latest"
          ? [...s.versions].sort((a, b) => (b.created ?? 0) - (a.created ?? 0))[0]
          : s.versions.find((x) => x.id === m![2])
      return v ? json(res, v) : json(res, { message: "not found" }, 404)
    }
    json(res, { message: `unhandled ${path}` }, 404)
  }

  const server: Server = createServer(handler)
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  for (const v of versions.values()) v.image_url = v.image_url.replace(/^.*\/img\//, `${origin}/img/`)

  return {
    apiUrl: `${origin}/v1`,
    token,
    project: data.project,
    data,
    tokens,
    imageRequests: () => images,
    stop: () => new Promise((r) => server.close(() => r())),
  }
}
