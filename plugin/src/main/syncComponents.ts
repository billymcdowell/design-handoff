/// <reference types="@figma/plugin-typings" />

// ─── Sync this file's components into the shared catalogue ────────────────
// 1. Read every component's structure and hash it (no image exports).
// 2. Compare with the server's hashes; export previews only for what changed.
// 3. Upload each changed component as soon as it's ready, a few at a time,
//    writing its variants through /api/batch.
// 4. Record the file's slice in the catalogue meta row, listing only the
//    components that were saved. One failing component doesn't stop the rest.

import {
  applySourceToMeta,
  defaultVariantOf,
  exportPreviews,
  extractComponentStructure,
  findLibraryRoots,
  formatComponentHistorySummary,
  itemRef,
  planComponentSync,
  type ExistingLibraryComponentRow,
  type ExtractedLibraryComponent,
  type ExtractedLibraryComponentVariant,
} from "./components"
import { runWithConcurrency } from "./concurrency"
import { getFoundationFileIdentity } from "./foundational"
import {
  ConflictError,
  createLibraryComponentRecord,
  deleteRecordsInBatches,
  findSharedComponentLibraryRecord,
  listLibraryComponentsByFileKey,
  listLibraryComponentVariants,
  runBatch,
  saveSharedComponentLibraryRecord,
  updateLibraryComponentRecord,
  type BatchItem,
  type LibraryComponentFields,
  type LibraryComponentVariantFields,
} from "./pbClient"

type Progress = (current: number, total: number, name: string) => void

export interface ComponentsSyncResult {
  fileName: string
  changeLabel: string
  /** "Name: reason" for each component that couldn't be saved. */
  failed: string[]
}

const READ_CONCURRENCY = 4
const UPLOAD_CONCURRENCY = 3
/** Variants per batch transaction; each carries a preview image. */
const VARIANT_BATCH_SIZE = 10
const MAX_META_ATTEMPTS = 3

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function componentFields(c: ExtractedLibraryComponent, fileKey: string, fileName: string): LibraryComponentFields {
  return {
    key: c.key,
    name: c.name,
    kind: c.kind,
    file_key: fileKey,
    file_name: fileName,
    figma_node_id: c.figma_node_id,
    page_name: c.page_name,
    hidden: c.hidden,
    variants: c.variants,
    tokens_used: c.tokens_used,
    description: c.description,
    content_hash: c.content_hash,
  }
}

function variantFields(componentId: string, v: ExtractedLibraryComponentVariant): LibraryComponentVariantFields {
  return {
    library_component: componentId,
    key: v.key,
    name: v.name,
    properties: v.properties,
    figma_node_id: v.figma_node_id,
    is_default: v.is_default,
    width: v.width,
    height: v.height,
    layers: v.layers,
    layer_details: v.layer_details,
    content_hash: v.content_hash,
  }
}

function previewFile(v: ExtractedLibraryComponentVariant): BatchItem["file"] {
  if (!v.previewBytes) return undefined
  return { fieldName: "preview", fileName: v.previewFileName, contentType: "image/png", bytes: v.previewBytes }
}

const VARIANTS_URL = "/api/collections/library_component_variants/records"

async function createComponent(token: string, c: ExtractedLibraryComponent, fileKey: string, fileName: string) {
  await exportPreviews(c.variantPayloads)
  const preview = defaultVariantOf(c)?.previewBytes
  // Saved without its hash until the variants are in, so a failure part-way
  // leaves a row the next sync will finish.
  const created = await createLibraryComponentRecord(
    token,
    { ...componentFields(c, fileKey, fileName), content_hash: "" },
    preview ? { bytes: preview, fileName: c.previewFileName } : undefined,
  )
  const id = String(created.id)
  await runBatch(
    token,
    c.variantPayloads.map((v) => ({
      request: { method: "POST", url: VARIANTS_URL, body: { ...variantFields(id, v) } },
      file: previewFile(v),
    })),
    VARIANT_BATCH_SIZE,
  )
  await updateLibraryComponentRecord(token, id, { ...componentFields(c, fileKey, fileName) })
}

async function updateComponent(
  token: string,
  existingId: string,
  c: ExtractedLibraryComponent,
  fileKey: string,
  fileName: string,
) {
  const existing = await listLibraryComponentVariants(token, existingId)
  const existingByKey = new Map(existing.map((row) => [String(row.key ?? ""), row]))
  const nextKeys = new Set(c.variantPayloads.map((v) => v.key))

  const changed = c.variantPayloads.filter((v) => existingByKey.get(v.key)?.content_hash !== v.content_hash)
  await exportPreviews(changed)

  const items: BatchItem[] = []
  for (const row of existing) {
    if (!nextKeys.has(String(row.key ?? ""))) {
      items.push({ request: { method: "DELETE", url: `${VARIANTS_URL}/${encodeURIComponent(String(row.id))}` } })
    }
  }
  for (const v of changed) {
    const prev = existingByKey.get(v.key)
    items.push({
      request: prev
        ? { method: "PATCH", url: `${VARIANTS_URL}/${encodeURIComponent(String(prev.id))}`, body: { ...variantFields(existingId, v) } }
        : { method: "POST", url: VARIANTS_URL, body: { ...variantFields(existingId, v) } },
      file: previewFile(v),
    })
  }

  await runBatch(token, items, VARIANT_BATCH_SIZE)

  // Last, so the new hash is only stored once the variants are saved. The
  // component's preview is its default variant's; it's uploaded only when
  // that variant changed (otherwise the stored file is still right).
  const preview = defaultVariantOf(c)?.previewBytes
  await updateLibraryComponentRecord(
    token,
    existingId,
    componentFields(c, fileKey, fileName),
    preview ? { bytes: preview, fileName: c.previewFileName } : undefined,
  )
}

function releasePreviews(c: ExtractedLibraryComponent) {
  for (const v of c.variantPayloads) v.previewBytes = undefined
}

export async function syncComponents(token: string, onProgress: Progress): Promise<ComponentsSyncResult> {
  const { fileKey, fileName } = getFoundationFileIdentity()
  const failed: string[] = []

  onProgress(0, 1, "Finding components…")
  const roots = await findLibraryRoots()

  // 1. Structure and hashes.
  let read = 0
  const keepKeys = new Set<string>()
  const extracted = await runWithConcurrency(
    roots,
    async ({ node, pageName }) => {
      try {
        return await extractComponentStructure(node, pageName)
      } catch (err) {
        failed.push(`${node.name}: ${errorText(err)}`)
        try {
          keepKeys.add(node.key)
        } catch {
          /* no key: nothing on the server to protect */
        }
        return null
      } finally {
        onProgress(++read, roots.length, `Reading ${node.name}`)
      }
    },
    READ_CONCURRENCY,
  )
  const components = extracted
    .filter((c): c is ExtractedLibraryComponent => c !== null)
    .sort((a, b) => a.name.localeCompare(b.name))

  // 2. Compare with the server.
  const existingMeta = await findSharedComponentLibraryRecord(token)
  const existingRows: ExistingLibraryComponentRow[] = (await listLibraryComponentsByFileKey(token, fileKey)).map(
    (row) => ({
      id: String(row.id),
      key: String(row.key ?? ""),
      name: String(row.name ?? ""),
      kind: row.kind === "COMPONENT_SET" ? "COMPONENT_SET" : "COMPONENT",
      content_hash: typeof row.content_hash === "string" ? row.content_hash : undefined,
    }),
  )
  const plan = planComponentSync({ existingMetaRaw: existingMeta?.data ?? null, existingRows, fileKey, extracted: components, keepKeys })
  if (plan.unchanged) {
    return { fileName, changeLabel: "no changes", failed }
  }

  // 3. Write.
  const deleted = new Set<string>()
  if (plan.toDelete.length > 0) {
    onProgress(0, 1, "Removing deleted components…")
    try {
      await deleteRecordsInBatches(token, "library_components", plan.toDelete.map((r) => r.id))
      for (const row of plan.toDelete) deleted.add(row.key)
    } catch (err) {
      failed.push(`Removing ${plan.toDelete.length} deleted component(s): ${errorText(err)}`)
    }
  }

  const writes = [
    ...plan.toCreate.map((component) => ({ component, existingId: null as string | null })),
    ...plan.toUpdate.map(({ component, existingId }) => ({ component, existingId: existingId as string | null })),
  ]
  const saved = new Set<string>()
  let written = 0
  await runWithConcurrency(
    writes,
    async ({ component, existingId }) => {
      onProgress(written, writes.length, `Uploading ${component.name}`)
      try {
        if (existingId) await updateComponent(token, existingId, component, fileKey, fileName)
        else await createComponent(token, component, fileKey, fileName)
        saved.add(component.key)
      } catch (err) {
        failed.push(`${component.name}: ${errorText(err)}`)
      } finally {
        releasePreviews(component)
        onProgress(++written, writes.length, component.name)
      }
    },
    UPLOAD_CONCURRENCY,
  )

  // 4. Meta row: list what is on the server now.
  const created = new Set(plan.toCreate.map((c) => c.key))
  const componentKeys = [
    ...components.map((c) => c.key).filter((k) => !created.has(k) || saved.has(k)),
    ...[...keepKeys].filter((k) => existingRows.some((r) => r.key === k)),
    ...plan.toDelete.filter((r) => !deleted.has(r.key)).map((r) => r.key),
  ]
  const source = {
    fileKey,
    fileName,
    componentKeys: [...new Set(componentKeys)],
    isInitial: plan.isInitial,
    added: plan.toCreate.filter((c) => saved.has(c.key)).map(itemRef),
    changed: plan.toUpdate.filter(({ component }) => saved.has(component.key)).map(({ component }) => itemRef(component)),
    removed: plan.toDelete.filter((r) => deleted.has(r.key)).map(itemRef),
  }
  const nothingSaved = source.added.length + source.changed.length + source.removed.length === 0
  if (nothingSaved && !plan.isInitial) {
    return { fileName, changeLabel: "no changes saved", failed }
  }

  for (let attempt = 1; ; attempt++) {
    const meta = attempt === 1 ? existingMeta : await findSharedComponentLibraryRecord(token)
    const next = applySourceToMeta(meta?.data ?? null, source)
    try {
      await saveSharedComponentLibraryRecord(token, meta, { data: next.data, components_count: next.componentsCount })
      return { fileName, changeLabel: formatComponentHistorySummary(next.historyEntry.summary), failed }
    } catch (err) {
      if (err instanceof ConflictError && attempt < MAX_META_ATTEMPTS) continue
      throw err
    }
  }
}
