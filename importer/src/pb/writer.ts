// Writes a MappedProject into PocketBase the same way the Figma plugin does:
// frame via multipart create, layers by depth through /api/batch with
// client-generated ids, then layer_details. See backend/SCHEMA.md.

import { randomInt } from "node:crypto"
import type PocketBase from "pocketbase"
import type { MappedFrame, MappedLayer, MappedProject, MappedScreen } from "../model.js"

/** Matches the batch.maxRequests setting (migration 1785666600). */
const BATCH_MAX_REQUESTS = 50
/** frames.image maxSize (10485760) in the initial migration. */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const ID_CHARS ="abcdefghijklmnopqrstuvwxyz0123456789"

export interface WriteProjectOptions {
  ownerId: string
  /** Import into this existing project. */
  targetProjectId?: string
  downloadImage: (url: string) => Promise<{ bytes: Uint8Array; contentType: string }>
  /** Count what would be created; write nothing, download nothing. */
  dryRun?: boolean
  /** Default 4. */
  imageConcurrency?: number
  onProgress?: (e: {
    phase: "project" | "sections" | "frame" | "skip"
    name: string
    current: number
    total: number
  }) => void
}

export interface WriteProjectResult {
  /** null on dryRun when the project does not exist yet. */
  projectId: string | null
  projectCreated: boolean
  sectionsCreated: number
  framesCreated: number
  framesSkipped: number
  layersCreated: number
  errors: Array<{ screen: string; versionHash: string; message: string }>
}

function generateId(): string {
  let id = ""
  for (let i = 0; i < 15; i++) id += ID_CHARS[randomInt(ID_CHARS.length)]
  return id
}

function errMessage(err: unknown): string {
  if (err && typeof err === "object" && "response" in err) {
    const e = err as { message?: string; response?: { message?: string; data?: unknown } }
    const data = e.response?.data
    const detail = data && Object.keys(data as object).length ? ` ${JSON.stringify(data)}` : ""
    return `${e.response?.message ?? e.message ?? "request failed"}${detail}`
  }
  return err instanceof Error ? err.message : String(err)
}

function isNotFound(err: unknown): boolean {
  return !!err && typeof err === "object" && (err as { status?: number }).status === 404
}

function extensionFor(contentType: string): string {
  const t = contentType.toLowerCase().split(";")[0].trim()
  switch (t) {
    case "image/jpeg":
    case "image/jpg":
      return "jpg"
    case "image/webp":
      return "webp"
    case "image/gif":
      return "gif"
    case "image/svg+xml":
      return "svg"
    default:
      return "png"
  }
}

interface FlatLayer {
  id: string
  parentId?: string
  siblingIndex: number
  layer: MappedLayer
}

/** Breadth-first, so every parent precedes its children (also across chunks). */
function flattenByDepth(roots: MappedLayer[]): FlatLayer[] {
  const out: FlatLayer[] = []
  let level: Array<{ layer: MappedLayer; parentId?: string; index: number }> = roots.map(
    (layer, index) => ({ layer, index }),
  )
  while (level.length) {
    const next: typeof level = []
    for (const item of level) {
      const id = generateId()
      out.push({ id, parentId: item.parentId, siblingIndex: item.index, layer: item.layer })
      item.layer.children.forEach((child, index) =>
        next.push({ layer: child, parentId: id, index }),
      )
    }
    level = next
  }
  return out
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

async function sendBatches(
  pb: PocketBase,
  collection: string,
  bodies: Array<Record<string, unknown>>,
): Promise<void> {
  for (const part of chunk(bodies, BATCH_MAX_REQUESTS)) {
    const batch = pb.createBatch()
    for (const body of part) batch.collection(collection).create(body)
    await batch.send()
  }
}

async function runPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const item = items[next++]
      await fn(item)
    }
  })
  await Promise.all(workers)
}

export async function writeProject(
  pb: PocketBase,
  project: MappedProject,
  opts: WriteProjectOptions,
): Promise<WriteProjectResult> {
  const dry = !!opts.dryRun
  const result: WriteProjectResult = {
    projectId: null,
    projectCreated: false,
    sectionsCreated: 0,
    framesCreated: 0,
    framesSkipped: 0,
    layersCreated: 0,
    errors: [],
  }
  const progress = opts.onProgress

  // ── Project ──────────────────────────────────────────────────────────────
  let projectId: string | null = null
  if (opts.targetProjectId) {
    try {
      const existing = await pb.collection("projects").getOne(opts.targetProjectId)
      projectId = existing.id
    } catch (err) {
      throw new Error(
        isNotFound(err)
          ? `Target project ${opts.targetProjectId} was not found (or you do not have access).`
          : `Could not load target project: ${errMessage(err)}`,
      )
    }
  } else {
    try {
      const found = await pb
        .collection("projects")
        .getFirstListItem(pb.filter("name = {:name} && owner = {:owner}", { name: project.name, owner: opts.ownerId }))
      projectId = found.id
    } catch (err) {
      if (!isNotFound(err)) throw err
      if (!dry) {
        const created = await pb.collection("projects").create({ owner: opts.ownerId, name: project.name })
        projectId = created.id
      }
      result.projectCreated = true
    }
  }
  result.projectId = projectId
  progress?.({ phase: "project", name: project.name, current: 1, total: 1 })

  // ── Sections ─────────────────────────────────────────────────────────────
  const sectionIds = new Map<string, string>()
  const existingSections = projectId
    ? await pb.collection("sections").getFullList({
        filter: pb.filter("project = {:p}", { p: projectId }),
        fields: "id,name",
      })
    : []
  for (const s of existingSections) sectionIds.set(String(s.name), s.id)
  // Sections used by screens but not listed are created too.
  const wanted = [...project.sections]
  for (const screen of project.screens) {
    if (screen.sectionName && !wanted.includes(screen.sectionName)) wanted.push(screen.sectionName)
  }
  let sectionCurrent = 0
  for (let i = 0; i < wanted.length; i++) {
    const name = wanted[i]
    sectionCurrent++
    if (!sectionIds.has(name)) {
      if (!dry && projectId) {
        const created = await pb.collection("sections").create({ project: projectId, name, sort_order: i })
        sectionIds.set(name, created.id)
      }
      result.sectionsCreated++
    }
    progress?.({ phase: "sections", name, current: sectionCurrent, total: wanted.length })
  }

  // ── Existing content hashes: one list query ──────────────────────────────
  const knownHashes = new Set<string>()
  if (projectId) {
    const rows = await pb.collection("frames").getFullList({
      filter: pb.filter("project = {:p} && content_hash != ''", { p: projectId }),
      fields: "content_hash",
      batch: 500,
    })
    for (const r of rows) knownHashes.add(String(r.content_hash))
  }

  // ── Frames ───────────────────────────────────────────────────────────────
  const total = project.screens.reduce((n, s) => n + s.versions.length, 0)
  let current = 0
  const concurrency = opts.imageConcurrency ?? 4

  const processVersion = async (screen: MappedScreen, v: MappedFrame): Promise<void> => {
    const idx = ++current
    if (knownHashes.has(v.contentHash)) {
      result.framesSkipped++
      progress?.({ phase: "skip", name: screen.name, current: idx, total })
      return
    }
    knownHashes.add(v.contentHash)
    progress?.({ phase: "frame", name: screen.name, current: idx, total })
    const flat = flattenByDepth(v.layers)
    if (dry || !projectId) {
      result.framesCreated++
      result.layersCreated += flat.length
      return
    }

    let frameId: string | null = null
    try {
      const img = await opts.downloadImage(v.imageUrl)
      if (img.bytes.byteLength > MAX_IMAGE_BYTES) {
        const mb = (img.bytes.byteLength / 1024 / 1024).toFixed(1)
        throw new Error(
          `Screen image is ${mb} MB; frames.image accepts at most 10 MB (raise maxSize on frames.image in PocketBase Admin to import it).`,
        )
      }
      const form = new FormData()
      form.set("name", screen.name)
      form.set("project", projectId)
      const sectionId = screen.sectionName ? sectionIds.get(screen.sectionName) : undefined
      if (sectionId) form.set("section", sectionId)
      form.set("width", String(v.width))
      form.set("height", String(v.height))
      form.set("content_hash", v.contentHash)
      if (v.figmaUrl) form.set("figma_url", v.figmaUrl)
      form.set("sort_order", String(screen.sortOrder))
      const bytes = new Uint8Array(img.bytes)
      form.set(
        "image",
        new File([bytes], `${screen.zeplinScreenId}.${extensionFor(img.contentType)}`, {
          type: img.contentType.split(";")[0].trim() || "image/png",
        }),
      )
      const frame = await pb.collection("frames").create(form)
      frameId = frame.id

      await sendBatches(
        pb,
        "layers",
        flat.map((f) => ({
          id: f.id,
          frame: frameId,
          ...(f.parentId ? { parent: f.parentId } : {}),
          name: f.layer.name,
          type: f.layer.type,
          x: f.layer.x,
          y: f.layer.y,
          width: f.layer.width,
          height: f.layer.height,
          clickable: true,
          sort_order: f.siblingIndex,
          ...(f.layer.figmaNodeId ? { figma_node_id: f.layer.figmaNodeId } : {}),
        })),
      )
      await sendBatches(
        pb,
        "layer_details",
        flat.map((f) => ({
          id: generateId(),
          layer: f.id,
          layout: f.layer.detail.layout,
          styles: f.layer.detail.styles,
          typography: f.layer.detail.typography,
          code: f.layer.detail.code,
          ...(f.layer.detail.component ? { component: f.layer.detail.component } : {}),
        })),
      )
      result.framesCreated++
      result.layersCreated += flat.length
    } catch (err) {
      knownHashes.delete(v.contentHash)
      let message = errMessage(err)
      if (frameId) {
        try {
          await pb.collection("frames").delete(frameId)
        } catch (delErr) {
          message += ` (also failed to remove the partial frame ${frameId}: ${errMessage(delErr)})`
        }
      }
      result.errors.push({ screen: screen.name, versionHash: v.contentHash, message })
    }
  }

  // Versions of one screen run in order; different screens run concurrently.
  await runPool(project.screens, concurrency, async (screen) => {
    for (const v of screen.versions) await processVersion(screen, v)
  })

  // ── frame_count = distinct frame names ───────────────────────────────────
  if (projectId && !dry) {
    const names = await pb.collection("frames").getFullList({
      filter: pb.filter("project = {:p}", { p: projectId }),
      fields: "name",
      batch: 500,
    })
    const count = new Set(names.map((r) => String(r.name))).size
    await pb.collection("projects").update(projectId, { frame_count: count })
  }

  return result
}
