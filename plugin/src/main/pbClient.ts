// ─── Stock PocketBase REST client (main thread) ────────────────────────────
// Records go through the standard records API:
//   GET/POST/PATCH  {server}/api/collections/{name}/records[/{id}]
// Auth is a `users` JWT in the `Authorization` header. Sign-in from Microsoft
// goes through the /api/plugin-auth relay (backend/pb_hooks/plugin_auth.pb.js).

import {
  buildBatchMultipartBody,
  buildMultipartBody,
  MultipartField,
  MultipartFile,
  randomBoundary,
} from "./multipart"
import { apiBase, appOrigin } from "./server"

/** Matches PocketBase Dashboard batch.maxRequests (migration 1785666600). */
export const BATCH_MAX_REQUESTS = 50

/** Concurrent individual frame PNG creates (images stay out of /api/batch). */
export const FRAME_UPLOAD_CONCURRENCY = 6

const PB_ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789"
const USERS_COLLECTION = "users"

/** Poll interval and timeout for Microsoft sign-in (the server keeps a session 5 minutes). */
const SIGN_IN_POLL_MS = 2000
const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000

/** PocketBase default id: 15 lowercase alphanumeric characters. */
export function generateRecordId(): string {
  let id = ""
  for (let i = 0; i < 15; i++) {
    id += PB_ID_CHARS[Math.floor(Math.random() * PB_ID_CHARS.length)]
  }
  return id
}

export function chunkArray<T>(items: T[], size: number): T[][] {
  if (size <= 0) return [items]
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

export interface PBRecord {
  id: string
  [key: string]: unknown
}

interface PBListResponse<T> {
  page: number
  perPage: number
  totalItems: number
  totalPages: number
  items: T[]
}

function recordsUrl(collection: string, id?: string, query?: string): string {
  const base = `${apiBase()}/api/collections/${collection}/records`
  const withId = id ? `${base}/${encodeURIComponent(id)}` : base
  return query ? `${withId}?${query}` : withId
}

function authHeaders(token: string): Record<string, string> {
  return { Authorization: token }
}

export type TokenValidation =
  | {
      ok: true
      displayName: string
      userId: string
      email: string | null
      /** JWT to store (from login or auth-refresh). */
      token: string
      /** `users.role` when present (`designer` | `developer`). */
      role: string | null
      /** False for developer accounts — API still rejects writes. */
      canPublish: boolean
    }
  | { ok: false; error: string; network?: boolean }

function displayNameFromRecord(record: Record<string, unknown> | null): string {
  if (!record) return "User"
  const name = record.name
  if (typeof name === "string" && name.trim()) return name.trim()
  const email = record.email
  if (typeof email === "string" && email.trim()) return email.trim()
  return "User"
}

function roleFromRecord(record: Record<string, unknown> | null): string | null {
  if (!record || typeof record.role !== "string") return null
  return record.role
}

/**
 * Publishing needs a designer account. Developers may sign in but can't
 * publish; PocketBase API rules enforce the same boundary.
 */
export function publishBlockedReason(role: string | null): string | null {
  if (role === "designer") return null
  if (role === "developer") {
    return "This account is a developer (read-only). Ask an admin to set your role to designer to publish."
  }
  return "Only designer accounts can publish. Ask an admin to set your role to designer."
}

function authResultFromBody(
  body: { token?: string; record?: Record<string, unknown> },
  fallbackToken?: string,
): TokenValidation {
  const record = body.record ?? null
  const userId = record && typeof record.id === "string" ? record.id : ""
  if (!userId) {
    return { ok: false, error: "Auth record missing id" }
  }
  const token = typeof body.token === "string" && body.token ? body.token : fallbackToken
  if (!token) {
    return { ok: false, error: "Auth response missing token" }
  }
  const role = roleFromRecord(record)
  return {
    ok: true,
    displayName: displayNameFromRecord(record),
    userId,
    email: record && typeof record.email === "string" ? record.email : null,
    token,
    role,
    canPublish: publishBlockedReason(role) === null,
  }
}

function unreachableMessage(err: unknown): string {
  const detail = err instanceof Error ? err.message : String(err)
  return `Can't reach ${apiBase()}. Check your connection. (${detail})`
}

function unreachable(err: unknown): TokenValidation {
  return { ok: false, network: true, error: unreachableMessage(err) }
}

/**
 * Microsoft sign-in, step 1: register a sign-in session. `secret` stays in the
 * plugin; only someone who knows it can collect the resulting token.
 */
export async function startSignInSession(
  secret: string,
): Promise<{ ok: true; id: string; code: string; url: string } | { ok: false; error: string }> {
  try {
    const res = await fetch(`${apiBase()}/api/plugin-auth/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret }),
    })
    if (!res.ok) {
      return { ok: false, error: `Couldn't start signing in: ${await pbErrorMessage(res)}` }
    }
    const body = (await res.json()) as { id: string; code: string }
    return {
      ok: true,
      id: body.id,
      code: body.code,
      url: `${appOrigin()}/oauth/start?session=${encodeURIComponent(body.id)}`,
    }
  } catch (err) {
    return { ok: false, error: unreachableMessage(err) }
  }
}

/**
 * Microsoft sign-in, step 2: wait until the person approves the session in
 * the browser, then collect a token with the secret.
 */
export async function waitForSignIn(
  sessionId: string,
  secret: string,
  signal: { cancelled: boolean },
): Promise<TokenValidation> {
  const deadline = Date.now() + SIGN_IN_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (signal.cancelled) return { ok: false, error: "Sign-in cancelled." }
    try {
      const res = await fetch(
        `${apiBase()}/api/plugin-auth/sessions/${encodeURIComponent(sessionId)}/claim`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ secret }),
        },
      )
      if (res.status === 200) {
        return authResultFromBody((await res.json()) as { token?: string; record?: Record<string, unknown> })
      }
      if (res.status === 404) {
        return { ok: false, error: "Sign-in expired. Try again." }
      }
    } catch {
      /* keep polling through network blips */
    }
    await sleep(SIGN_IN_POLL_MS)
  }
  return { ok: false, error: "Sign-in timed out. Finish signing in in the browser within 5 minutes." }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Sign in with a `users` email and password. */
export async function authWithPassword(email: string, password: string): Promise<TokenValidation> {
  try {
    const res = await fetch(`${apiBase()}/api/collections/${USERS_COLLECTION}/auth-with-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identity: email, password }),
    })
    if (!res.ok) {
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        return { ok: false, error: "Wrong email or password." }
      }
      if (res.status === 429) {
        return { ok: false, error: "Too many attempts. Wait a few seconds and try again." }
      }
      return { ok: false, error: await pbErrorMessage(res) }
    }
    return authResultFromBody((await res.json()) as { token?: string; record?: Record<string, unknown> })
  } catch (err) {
    return unreachable(err)
  }
}

/**
 * Checks a stored token with auth-refresh, which also returns a fresh token
 * and the current role.
 */
export async function validateAuthToken(token: string): Promise<TokenValidation> {
  try {
    const res = await fetch(`${apiBase()}/api/collections/${USERS_COLLECTION}/auth-refresh`, {
      method: "POST",
      headers: { ...authHeaders(token), "Content-Type": "application/json" },
    })
    if (res.ok) {
      return authResultFromBody(
        (await res.json()) as { token?: string; record?: Record<string, unknown> },
        token,
      )
    }
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      return { ok: false, error: "Your session expired. Sign in again." }
    }
    return { ok: false, error: await pbErrorMessage(res) }
  } catch (err) {
    return unreachable(err)
  }
}

async function pbErrorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as {
      message?: string
      data?: Record<string, { message?: string }>
    }
    if (body?.data && Object.keys(body.data).length > 0) {
      const fieldErrors = Object.entries(body.data)
        .map(([field, info]) => `${field}: ${info?.message ?? "invalid"}`)
        .join("; ")
      return `${body.message || "Request failed"} (${fieldErrors})`
    }
    return body?.message || `HTTP ${res.status}`
  } catch {
    return `HTTP ${res.status}`
  }
}

async function pbJson<T>(
  url: string,
  method: string,
  token: string,
  body?: unknown,
): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: {
      ...authHeaders(token),
      "Content-Type": "application/json",
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    throw new Error(await pbErrorMessage(res))
  }
  return (await res.json()) as T
}

// ─── Projects ───────────────────────────────────────────────────────────────
export async function listProjectRecords(token: string): Promise<PBRecord[]> {
  const res = await fetch(
    recordsUrl("projects", undefined, "perPage=200&sort=-updated"),
    { headers: { ...authHeaders(token), "Content-Type": "application/json" } },
  )
  if (res.status === 401 || res.status === 403) {
    const err = new Error("Session expired. Please log in again.") as Error & {
      unauthorized?: boolean
    }
    err.unauthorized = true
    throw err
  }
  if (!res.ok) throw new Error(await pbErrorMessage(res))
  const data = (await res.json()) as PBListResponse<PBRecord> | PBRecord[]
  return Array.isArray(data) ? data : data.items
}

/** Existence check — returns true if the project record still exists. */
export async function projectExists(token: string, id: string): Promise<boolean> {
  const res = await fetch(recordsUrl("projects", id), {
    headers: { ...authHeaders(token), "Content-Type": "application/json" },
  })
  return res.ok
}

export async function updateProjectRecord(
  token: string,
  id: string,
  data: { figma_file_url?: string },
): Promise<PBRecord> {
  return pbJson<PBRecord>(recordsUrl("projects", id), "PATCH", token, data)
}

// ─── Frames ─────────────────────────────────────────────────────────────────
export interface FrameFields {
  project: string
  name: string
  width?: number
  height?: number
  figma_url?: string
  image_url?: string
  sort_order?: number
  /** Optional project section id — copied from the previous version on republish. */
  section?: string
  /** Fingerprint used to skip unchanged republishes. */
  content_hash?: string
  /** Figma page name the frame was published from. */
  page_name?: string
}

function escapeFilterValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')
}

/** Latest version of a screen (same project + name), or null if never published. */
export async function getLatestFrameByName(
  token: string,
  projectId: string,
  name: string,
): Promise<PBRecord | null> {
  const filter = encodeURIComponent(
    `project = "${escapeFilterValue(projectId)}" && name = "${escapeFilterValue(name)}"`,
  )
  const res = await fetch(
    recordsUrl("frames", undefined, `perPage=1&sort=-created&filter=${filter}`),
    { headers: { ...authHeaders(token), "Content-Type": "application/json" } },
  )
  if (!res.ok) return null
  const data = (await res.json()) as PBListResponse<PBRecord>
  return data.items[0] ?? null
}

/** Create a frames row. If `image` bytes are supplied, attach them to the
 *  `image` file field via a hand-built multipart request. */
export async function createFrameRecord(
  token: string,
  fields: FrameFields,
  image?: { bytes: Uint8Array; fileName: string; contentType: string },
): Promise<PBRecord> {
  if (!image) {
    return pbJson<PBRecord>(recordsUrl("frames"), "POST", token, fields)
  }

  const boundary = randomBoundary()
  const textFields: MultipartField[] = []
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue
    textFields.push({ name: key, value: String(value) })
  }
  const body = buildMultipartBody(boundary, textFields, [
    { name: "image", fileName: image.fileName, contentType: image.contentType, bytes: image.bytes },
  ])

  const res = await fetch(recordsUrl("frames"), {
    method: "POST",
    headers: {
      ...authHeaders(token),
      "Content-Type": `multipart/form-data; boundary=${boundary}`,
    },
    body: body as unknown as BodyInit,
  })
  if (!res.ok) throw new Error(await pbErrorMessage(res))
  return (await res.json()) as PBRecord
}

// ─── Batch API ──────────────────────────────────────────────────────────────
export interface BatchRequest {
  method: "POST" | "PATCH" | "PUT" | "DELETE"
  url: string
  body?: Record<string, unknown>
  headers?: Record<string, string>
}

/** File attached to batch request index N as `requests.N.fieldName`. */
export interface BatchFileAttachment {
  requestIndex: number
  fieldName: string
  fileName: string
  contentType: string
  bytes: Uint8Array
}

export interface BatchResultItem {
  status: number
  body: unknown
}

/**
 * `POST /api/batch` — JSON by default; multipart when `files` are supplied
 * (`@jsonPayload` + `requests.N.fieldName`). Batch must be enabled server-side.
 */
export async function sendBatch(
  token: string,
  requests: BatchRequest[],
  files?: BatchFileAttachment[],
): Promise<BatchResultItem[]> {
  if (requests.length === 0) return []
  if (requests.length > BATCH_MAX_REQUESTS) {
    throw new Error(
      `Batch size ${requests.length} exceeds max ${BATCH_MAX_REQUESTS}`,
    )
  }

  const payload = { requests }
  const url = `${apiBase()}/api/batch`

  let res: Response
  if (files && files.length > 0) {
    const boundary = randomBoundary()
    const multipartFiles: MultipartFile[] = files.map((f) => ({
      name: `requests.${f.requestIndex}.${f.fieldName}`,
      fileName: f.fileName,
      contentType: f.contentType,
      bytes: f.bytes,
    }))
    const body = buildBatchMultipartBody(
      boundary,
      JSON.stringify(payload),
      multipartFiles,
    )
    res = await fetch(url, {
      method: "POST",
      headers: {
        ...authHeaders(token),
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
      },
      body: body as unknown as BodyInit,
    })
  } else {
    res = await fetch(url, {
      method: "POST",
      headers: {
        ...authHeaders(token),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    })
  }

  if (!res.ok) {
    throw new Error(await pbErrorMessage(res))
  }
  return (await res.json()) as BatchResultItem[]
}

export interface BatchItem {
  request: BatchRequest
  /** Optional file for this request, e.g. a preview image. */
  file?: Omit<BatchFileAttachment, "requestIndex">
}

function batchItemError(item: BatchResultItem): string {
  const body = item.body as { message?: unknown; data?: Record<string, { message?: string }> } | null
  const fields =
    body?.data && typeof body.data === "object"
      ? Object.entries(body.data)
          .map(([field, info]) => `${field}: ${info?.message ?? "invalid"}`)
          .join("; ")
      : ""
  const message = typeof body?.message === "string" ? body.message : `HTTP ${item.status}`
  return fields ? `${message} (${fields})` : message
}

/**
 * Sends `items` through /api/batch, `chunkSize` per transaction, and throws
 * on the first failed request. Each chunk commits or rolls back as a whole.
 */
export async function runBatch(
  token: string,
  items: BatchItem[],
  chunkSize = BATCH_MAX_REQUESTS,
): Promise<BatchResultItem[]> {
  const results: BatchResultItem[] = []
  for (const chunk of chunkArray(items, Math.min(chunkSize, BATCH_MAX_REQUESTS))) {
    const files: BatchFileAttachment[] = []
    chunk.forEach((item, requestIndex) => {
      if (item.file) files.push({ ...item.file, requestIndex })
    })
    const chunkResults = await sendBatch(
      token,
      chunk.map((item) => item.request),
      files,
    )
    chunkResults.forEach((item, i) => {
      if (item.status < 200 || item.status >= 300) {
        const { method, url } = chunk[i].request
        throw new Error(`${method} ${url} failed: ${batchItemError(item)}`)
      }
    })
    results.push(...chunkResults)
  }
  return results
}

/** Create many records via `/api/batch`, chunked to BATCH_MAX_REQUESTS. */
export async function createRecordsInBatches(
  token: string,
  collection: string,
  records: Array<Record<string, unknown>>,
): Promise<PBRecord[]> {
  const results = await runBatch(
    token,
    records.map((body) => ({ request: { method: "POST", url: `/api/collections/${collection}/records`, body } })),
  )
  return results.map((item) => item.body as PBRecord)
}

/** Delete many records via `/api/batch`. */
export async function deleteRecordsInBatches(token: string, collection: string, ids: string[]): Promise<void> {
  await runBatch(
    token,
    ids.map((id) => ({
      request: { method: "DELETE", url: `/api/collections/${collection}/records/${encodeURIComponent(id)}` },
    })),
  )
}

// ─── Layers ─────────────────────────────────────────────────────────────────
export interface LayerFields {
  /** Optional client-pregenerated PocketBase id (for batch parent refs). */
  id?: string
  frame: string
  parent?: string
  name: string
  type: string
  x?: number
  y?: number
  width?: number
  height?: number
  clickable?: boolean
  sort_order?: number
  /** Raw Figma node id for deep links. */
  figma_node_id?: string
}

// ─── Layer details ───────────────────────────────────────────────────────────
export interface LayerDetailFields {
  id?: string
  layer: string
  layout: unknown
  styles: unknown
  typography: unknown
  code: unknown
  component?: unknown
}

// ─── Foundations (single-tenant singleton, slug=default) ─────────────────────

/** Fixed singleton key for this deploy. */
export const SHARED_FOUNDATIONS_SLUG = "default"

export interface FoundationFields {
  slug: string
  data: unknown
  variables_count: number
  styles_count: number
}

export async function findSharedFoundationRecord(
  token: string,
): Promise<PBRecord | null> {
  const filter = encodeURIComponent(`slug = "${SHARED_FOUNDATIONS_SLUG}"`)
  const res = await fetch(
    recordsUrl("foundations", undefined, `perPage=1&filter=${filter}`),
    { headers: { ...authHeaders(token), "Content-Type": "application/json" } },
  )
  if (!res.ok) return null
  const data = (await res.json()) as PBListResponse<PBRecord>
  return data.items[0] ?? null
}

/** Someone else saved a shared row after we read it; re-read and merge. */
export class ConflictError extends Error {}

/**
 * Writes a shared singleton row read earlier as `existing` (null when there
 * was none). The server answers 409 when the row changed since then
 * (pb_hooks/main.pb.js), and a concurrent first save trips the unique slug;
 * both become ConflictError.
 */
async function saveSingleton(
  token: string,
  collection: string,
  slug: string,
  existing: PBRecord | null,
  fields: Record<string, unknown>,
): Promise<PBRecord> {
  const headers = { ...authHeaders(token), "Content-Type": "application/json" }
  const res = existing
    ? await fetch(recordsUrl(collection, existing.id), {
        method: "PATCH",
        headers,
        body: JSON.stringify({ ...fields, expected_updated: existing.updated }),
      })
    : await fetch(recordsUrl(collection), {
        method: "POST",
        headers,
        body: JSON.stringify({ slug, ...fields }),
      })
  if (res.ok) return (await res.json()) as PBRecord
  if (res.status === 409) throw new ConflictError(await pbErrorMessage(res))
  const message = await pbErrorMessage(res)
  if (!existing && res.status === 400) {
    const filter = encodeURIComponent(`slug = "${escapeFilterValue(slug)}"`)
    const check = await fetch(recordsUrl(collection, undefined, `perPage=1&fields=id&filter=${filter}`), { headers })
    if (check.ok && ((await check.json()) as PBListResponse<PBRecord>).items.length > 0) {
      throw new ConflictError(message)
    }
  }
  throw new Error(message)
}

/** Saves the shared foundations catalog. See saveSingleton for conflicts. */
export function saveSharedFoundationRecord(
  token: string,
  existing: PBRecord | null,
  fields: Omit<FoundationFields, "slug">,
): Promise<PBRecord> {
  return saveSingleton(token, "foundations", SHARED_FOUNDATIONS_SLUG, existing, { ...fields })
}

// ─── Component libraries (singleton meta + library_components rows) ──────────

export const SHARED_COMPONENT_LIBRARIES_SLUG = "default"

export interface ComponentLibraryMetaFields {
  slug: string
  data: unknown
  components_count: number
}

export async function findSharedComponentLibraryRecord(
  token: string,
): Promise<PBRecord | null> {
  const filter = encodeURIComponent(
    `slug = "${SHARED_COMPONENT_LIBRARIES_SLUG}"`,
  )
  const res = await fetch(
    recordsUrl("component_libraries", undefined, `perPage=1&filter=${filter}`),
    { headers: { ...authHeaders(token), "Content-Type": "application/json" } },
  )
  if (!res.ok) return null
  const data = (await res.json()) as PBListResponse<PBRecord>
  return data.items[0] ?? null
}

/** Saves the shared component catalogue meta row. See saveSingleton for conflicts. */
export function saveSharedComponentLibraryRecord(
  token: string,
  existing: PBRecord | null,
  fields: Omit<ComponentLibraryMetaFields, "slug">,
): Promise<PBRecord> {
  return saveSingleton(token, "component_libraries", SHARED_COMPONENT_LIBRARIES_SLUG, existing, { ...fields })
}

export interface LibraryComponentFields {
  key: string
  name: string
  kind: "COMPONENT" | "COMPONENT_SET"
  file_key: string
  file_name: string
  figma_node_id?: string
  page_name?: string
  hidden?: boolean
  variants?: unknown
  tokens_used?: unknown
  description?: string
  content_hash?: string
}

export async function listLibraryComponentsByFileKey(
  token: string,
  fileKey: string,
): Promise<PBRecord[]> {
  const filter = encodeURIComponent(
    `file_key = "${escapeFilterValue(fileKey)}"`,
  )
  const items: PBRecord[] = []
  let page = 1
  for (;;) {
    const res = await fetch(
      recordsUrl(
        "library_components",
        undefined,
        `page=${page}&perPage=200&fields=id,key,name,kind,content_hash&filter=${filter}`,
      ),
      { headers: { ...authHeaders(token), "Content-Type": "application/json" } },
    )
    if (!res.ok) throw new Error(await pbErrorMessage(res))
    const data = (await res.json()) as PBListResponse<PBRecord>
    items.push(...data.items)
    if (items.length >= data.totalItems || data.items.length === 0) break
    page += 1
  }
  return items
}

async function upsertLibraryComponentMultipart(
  token: string,
  method: "POST" | "PATCH",
  url: string,
  fields: LibraryComponentFields,
  preview?: { bytes: Uint8Array; fileName: string },
): Promise<PBRecord> {
  if (!preview) {
    return pbJson<PBRecord>(url, method, token, fields as unknown as Record<string, unknown>)
  }

  const boundary = randomBoundary()
  const textFields: MultipartField[] = []
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue
    const serialized =
      typeof value === "object" ? JSON.stringify(value) : String(value)
    textFields.push({ name: key, value: serialized })
  }
  const body = buildMultipartBody(boundary, textFields, [
    {
      name: "preview",
      fileName: preview.fileName,
      contentType: "image/png",
      bytes: preview.bytes,
    },
  ])

  const res = await fetch(url, {
    method,
    headers: {
      ...authHeaders(token),
      "Content-Type": `multipart/form-data; boundary=${boundary}`,
    },
    body: body as unknown as BodyInit,
  })
  if (!res.ok) throw new Error(await pbErrorMessage(res))
  return (await res.json()) as PBRecord
}

export async function createLibraryComponentRecord(
  token: string,
  fields: LibraryComponentFields,
  preview?: { bytes: Uint8Array; fileName: string },
): Promise<PBRecord> {
  return upsertLibraryComponentMultipart(
    token,
    "POST",
    recordsUrl("library_components"),
    fields,
    preview,
  )
}

export async function updateLibraryComponentRecord(
  token: string,
  id: string,
  fields: LibraryComponentFields,
  preview?: { bytes: Uint8Array; fileName: string },
): Promise<PBRecord> {
  return upsertLibraryComponentMultipart(
    token,
    "PATCH",
    recordsUrl("library_components", id),
    fields,
    preview,
  )
}

// ─── library_component_variants ──────────────────────────────────────────────

export interface LibraryComponentVariantFields {
  library_component: string
  key: string
  name: string
  properties?: unknown
  figma_node_id?: string
  is_default?: boolean
  width?: number
  height?: number
  layers?: unknown
  layer_details?: unknown
  content_hash?: string
}

export async function listLibraryComponentVariants(
  token: string,
  libraryComponentId: string,
  /** Comma-separated fields to return; the inspect JSON can be large. */
  fields = "id,key,content_hash,is_default",
): Promise<PBRecord[]> {
  const filter = encodeURIComponent(
    `library_component = "${escapeFilterValue(libraryComponentId)}"`,
  )
  const items: PBRecord[] = []
  let page = 1
  for (;;) {
    const res = await fetch(
      recordsUrl(
        "library_component_variants",
        undefined,
        `page=${page}&perPage=200&fields=${encodeURIComponent(fields)}&filter=${filter}`,
      ),
      { headers: { ...authHeaders(token), "Content-Type": "application/json" } },
    )
    if (!res.ok) throw new Error(await pbErrorMessage(res))
    const data = (await res.json()) as PBListResponse<PBRecord>
    items.push(...data.items)
    if (items.length >= data.totalItems || data.items.length === 0) break
    page += 1
  }
  return items
}
