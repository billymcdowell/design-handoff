import type {
  ZDesignTokens,
  ZProject,
  ZProjectExport,
  ZScreen,
  ZScreenSection,
  ZScreenVersion,
  ZScreenVersionSummary,
} from "./types.js"

// Endpoint paths verified against https://docs.zeplin.dev/reference/* (getprojects,
// getproject, getprojectscreens, getscreensections, getscreenversions,
// getscreenversion, getlatestscreenversion, getprojectdesigntokens).
// List endpoints take limit (1-100, default 30) and offset.

export interface ZeplinClientOptions {
  token: string
  baseUrl?: string
  fetch?: typeof fetch
  maxConcurrency?: number
  maxRetries?: number
  sleep?: (ms: number) => Promise<void>
}

export class ZeplinError extends Error {
  status: number
  url: string
  constructor(message: string, status: number, url: string) {
    super(message)
    this.name = "ZeplinError"
    this.status = status
    this.url = url
  }
}

const PAGE_SIZE = 100
const BASE_DELAY_MS = 500
const MAX_DELAY_MS = 30_000

export class ZeplinClient {
  private readonly token: string
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly maxRetries: number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly maxConcurrency: number
  private inFlight = 0
  private waiters: Array<() => void> = []

  constructor(opts: ZeplinClientOptions) {
    this.token = opts.token
    this.baseUrl = (opts.baseUrl ?? "https://api.zeplin.dev/v1").replace(/\/+$/, "")
    this.fetchImpl = opts.fetch ?? globalThis.fetch
    this.maxRetries = opts.maxRetries ?? 5
    this.maxConcurrency = Math.max(1, opts.maxConcurrency ?? 4)
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  }

  listProjects(): Promise<ZProject[]> {
    return this.paginate<ZProject>("/projects")
  }
  getProject(projectId: string): Promise<ZProject> {
    return this.getJson(`/projects/${enc(projectId)}`)
  }
  listScreenSections(projectId: string): Promise<ZScreenSection[]> {
    return this.paginate<ZScreenSection>(`/projects/${enc(projectId)}/screen_sections`)
  }
  listScreens(projectId: string): Promise<ZScreen[]> {
    return this.paginate<ZScreen>(`/projects/${enc(projectId)}/screens`)
  }
  listScreenVersions(projectId: string, screenId: string): Promise<ZScreenVersionSummary[]> {
    return this.paginate<ZScreenVersionSummary>(
      `/projects/${enc(projectId)}/screens/${enc(screenId)}/versions`,
    )
  }
  getScreenVersion(projectId: string, screenId: string, versionId: string): Promise<ZScreenVersion> {
    return this.getJson(
      `/projects/${enc(projectId)}/screens/${enc(screenId)}/versions/${enc(versionId)}`,
    )
  }
  getLatestScreenVersion(projectId: string, screenId: string): Promise<ZScreenVersion> {
    return this.getJson(`/projects/${enc(projectId)}/screens/${enc(screenId)}/versions/latest`)
  }
  getDesignTokens(projectId: string): Promise<ZDesignTokens> {
    return this.getJson(`/projects/${enc(projectId)}/design_tokens?token_name_case=original`)
  }

  async downloadImage(url: string): Promise<{ bytes: Uint8Array; contentType: string }> {
    // Signed CDN URLs: no Authorization header.
    const res = await this.request(url, { auth: false })
    const bytes = new Uint8Array(await res.arrayBuffer())
    return { bytes, contentType: res.headers.get("content-type") ?? "application/octet-stream" }
  }

  private async getJson<T>(path: string): Promise<T> {
    const res = await this.request(this.baseUrl + path, { auth: true })
    return (await res.json()) as T
  }

  private async paginate<T>(path: string): Promise<T[]> {
    const out: T[] = []
    const sep = path.includes("?") ? "&" : "?"
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const page = await this.getJson<T[]>(`${path}${sep}limit=${PAGE_SIZE}&offset=${offset}`)
      if (!Array.isArray(page)) break
      out.push(...page)
      if (page.length < PAGE_SIZE) break
    }
    return out
  }

  private async acquire(): Promise<void> {
    if (this.inFlight < this.maxConcurrency) {
      this.inFlight++
      return
    }
    await new Promise<void>((resolve) => this.waiters.push(resolve))
  }

  private release(): void {
    const next = this.waiters.shift()
    if (next) next() // slot handed over; inFlight unchanged
    else this.inFlight--
  }

  private async request(url: string, o: { auth: boolean }): Promise<Response> {
    const headers: Record<string, string> = o.auth
      ? { Authorization: `Bearer ${this.token}`, Accept: "application/json" }
      : {}
    for (let attempt = 0; ; attempt++) {
      let res: Response | undefined
      let netErr: unknown
      await this.acquire()
      try {
        res = await this.fetchImpl(url, { headers })
        if (res.ok) {
          // Read the body inside the slot is up to the caller; return as is.
          return res
        }
      } catch (e) {
        netErr = e
      } finally {
        this.release()
      }

      const retryable = netErr !== undefined || res!.status === 429 || res!.status >= 500
      if (!retryable || attempt >= this.maxRetries) {
        if (netErr !== undefined) {
          throw new ZeplinError(`Network error for ${url}: ${scrub(String(netErr), this.token)}`, 0, url)
        }
        let body = ""
        try {
          body = (await res!.text()).slice(0, 500)
        } catch {
          /* ignore */
        }
        throw new ZeplinError(
          scrub(`Zeplin ${res!.status} for ${url}${body ? `: ${body}` : ""}`, this.token),
          res!.status,
          url,
        )
      }
      // Drain the body so the connection is released.
      if (res) await res.arrayBuffer().catch(() => undefined)
      await this.sleep(this.delayFor(res, attempt))
    }
  }

  private delayFor(res: Response | undefined, attempt: number): number {
    const ra = res?.headers.get("retry-after")
    if (ra) {
      const secs = Number(ra)
      if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, 120_000)
    }
    const exp = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** attempt)
    return Math.round(exp / 2 + Math.random() * (exp / 2))
  }
}

function enc(s: string): string {
  return encodeURIComponent(s)
}

function scrub(s: string, token: string): string {
  return token ? s.split(token).join("[redacted]") : s
}

export interface FetchProjectExportOptions {
  latestOnly?: boolean
  onProgress?: (e: { screen: string; index: number; total: number }) => void
}

export async function fetchProjectExport(
  client: ZeplinClient,
  projectId: string,
  opts: FetchProjectExportOptions = {},
): Promise<ZProjectExport> {
  const [project, sections, screens] = await Promise.all([
    client.getProject(projectId),
    client.listScreenSections(projectId),
    client.listScreens(projectId),
  ])
  const total = screens.length
  let done = 0
  const results = await Promise.all(
    screens.map(async (screen) => {
      let versions: ZScreenVersion[]
      if (opts.latestOnly) {
        versions = [await client.getLatestScreenVersion(projectId, screen.id)]
      } else {
        const summaries = await client.listScreenVersions(projectId, screen.id)
        versions = await Promise.all(
          summaries.map((v) => client.getScreenVersion(projectId, screen.id, v.id)),
        )
      }
      versions.sort((a, b) => (a.created ?? 0) - (b.created ?? 0))
      opts.onProgress?.({ screen: screen.name, index: ++done, total })
      return { screen, versions }
    }),
  )
  return { project, sections, screens: results }
}
