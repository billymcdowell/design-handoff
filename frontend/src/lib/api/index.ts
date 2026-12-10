import { ClientResponseError } from "pocketbase"
import { pb } from "../pocketbase"
import { currentUserId } from "../auth"
import { framesByNameFilter, projectFilter, escapeFilterValue } from "../pb-filter"
import { removeFoundationSourceFromData } from "@/features/foundations/catalog"
import { removeComponentLibrarySourceFromData } from "@/features/components/catalog"
import type {
  ComponentLibrary,
  Feedback,
  FeedbackType,
  Foundation,
  Frame,
  Layer,
  LayerDetail,
  LibraryComponent,
  LibraryComponentVariantRecord,
  Project,
  Section,
} from "../types"

// ─── Projects ───────────────────────────────────────────────
/** All projects visible to the signed-in user (admins + developers). */
export async function getUserProjects(): Promise<Project[]> {
  if (!pb.authStore.isValid) return []
  return pb.collection("projects").getFullList<Project>({
    sort: "-updated",
    // Allow concurrent callers (layout + page) without autocancelling each other.
    requestKey: null,
  })
}

export async function getUserProjectById(id: string): Promise<Project> {
  return pb.collection("projects").getOne<Project>(id)
}

export async function createUserProject(data: {
  name?: string
  thumbnail_url?: string
  figma_file_url?: string
  frame_count?: number
}): Promise<Project> {
  const owner = currentUserId()
  return pb.collection("projects").create<Project>({
    owner,
    name: data.name ?? "Untitled",
    thumbnail_url: data.thumbnail_url,
    figma_file_url: data.figma_file_url,
    frame_count: data.frame_count ?? 0,
  })
}

export async function updateUserProject(data: {
  id: string
  name?: string
  thumbnail_url?: string
  figma_file_url?: string
  frame_count?: number
}): Promise<Project> {
  return pb.collection("projects").update<Project>(data.id, {
    name: data.name,
    thumbnail_url: data.thumbnail_url,
    figma_file_url: data.figma_file_url,
    frame_count: data.frame_count,
  })
}

export async function deleteUserProject(id: string): Promise<boolean> {
  try {
    await pb.collection("projects").delete(id)
    return true
  } catch {
    return false
  }
}

// ─── Sections ───────────────────────────────────────────────
export async function getProjectSections(projectId: string): Promise<Section[]> {
  return pb.collection("sections").getFullList<Section>({
    filter: projectFilter(projectId),
    sort: "sort_order,name",
  })
}

export async function createSection(data: {
  project: string
  name: string
  sort_order?: number
}): Promise<Section> {
  return pb.collection("sections").create<Section>({
    project: data.project,
    name: data.name,
    sort_order: data.sort_order ?? 0,
  })
}

export async function updateSection(data: {
  id: string
  name?: string
  sort_order?: number
}): Promise<Section> {
  return pb.collection("sections").update<Section>(data.id, {
    name: data.name,
    sort_order: data.sort_order,
  })
}

export async function deleteSection(id: string): Promise<boolean> {
  try {
    await pb.collection("sections").delete(id)
    return true
  } catch {
    return false
  }
}

// ─── Frames ─────────────────────────────────────────────────
/** The viewer shows the project's Figma link and owner. Lists leave it out:
 *  every frame of a project would repeat the same project and owner. */
const frameExpand = "project.owner"

export async function getFrame(frameId: string): Promise<Frame | null> {
  try {
    return await pb.collection("frames").getOne<Frame>(frameId, { expand: frameExpand })
  } catch {
    return null
  }
}

export async function getProjectFrames(projectId: string): Promise<Frame[]> {
  return pb.collection("frames").getFullList<Frame>({
    filter: projectFilter(projectId),
    sort: "-created",
    // The frame viewer loads this alongside getFramesByName; same path would autocancel.
    requestKey: null,
  })
}

/** Newest published frame with an image — used as the project card cover. */
export async function getProjectCoverFrame(projectId: string): Promise<Frame | null> {
  const { items } = await pb.collection("frames").getList<Frame>(1, 1, {
    filter: `${projectFilter(projectId)} && (image != "" || thumbnail != "")`,
    sort: "-created",
    fields: "id,collectionId,image,thumbnail",
    skipTotal: true,
    // One request per project card, all on the same path.
    requestKey: null,
  })
  return items[0] ?? null
}

/** All versions of a screen (same project + name). */
export async function getFramesByName(projectId: string, name: string): Promise<Frame[]> {
  return pb.collection("frames").getFullList<Frame>({
    filter: framesByNameFilter(projectId, name),
    sort: "-created",
    expand: frameExpand,
    requestKey: null,
  })
}

export async function updateFrame(data: {
  id: string
  name?: string
  figma_url?: string
  section?: string | null
}): Promise<Frame> {
  return pb.collection("frames").update<Frame>(data.id, {
    name: data.name,
    figma_url: data.figma_url,
    ...(data.section !== undefined ? { section: data.section || "" } : {}),
  })
}

/** Assign every version of a screen (project + name) to a section (or clear it). */
export async function setScreenSection(
  projectId: string,
  frameName: string,
  sectionId: string | null,
): Promise<void> {
  const versions = await getFramesByName(projectId, frameName)
  await Promise.all(
    versions.map((frame) =>
      pb.collection("frames").update(frame.id, { section: sectionId || "" }),
    ),
  )
}

/** Move multiple screens (by name) into a section. Dedupes names. */
export async function setScreensSection(
  projectId: string,
  frameNames: string[],
  sectionId: string | null,
): Promise<void> {
  const unique = new Set(frameNames.filter(Boolean))
  if (unique.size === 0) return
  const all = await getProjectFrames(projectId)
  const toUpdate = all.filter((frame) => unique.has(frame.name))
  // Sequential batches avoid PocketBase autocancel races on many parallel writes.
  const chunkSize = 8
  for (let i = 0; i < toUpdate.length; i += chunkSize) {
    const chunk = toUpdate.slice(i, i + chunkSize)
    await Promise.all(
      chunk.map((frame) =>
        pb.collection("frames").update(frame.id, { section: sectionId || "" }),
      ),
    )
  }
}

export async function deleteFrame(id: string): Promise<boolean> {
  try {
    await pb.collection("frames").delete(id)
    return true
  } catch (error) {
    console.error("Error deleting frame:", error)
    return false
  }
}

// ─── Layers ─────────────────────────────────────────────────
export async function getLayersByFrame(frameId: string): Promise<Layer[]> {
  return pb.collection("layers").getFullList<Layer>({
    filter: `frame = "${escapeFilterValue(frameId)}"`,
    sort: "sort_order",
  })
}

// ─── Layer Details ──────────────────────────────────────────
export async function getLayerDetails(layerId: string): Promise<LayerDetail | null> {
  try {
    return await pb
      .collection("layer_details")
      .getFirstListItem<LayerDetail>(`layer = "${escapeFilterValue(layerId)}"`)
  } catch {
    return null
  }
}

export type LayerDetailSummary = {
  padding?: { top: number; right: number; bottom: number; left: number }
  component?: LayerDetail["component"]
}

/** Padding + component specs for every layer of a frame in one query (avoids N+1).
 *  Filters on the frame, not a list of layer ids, which PocketBase rejects past ~120 layers. */
export async function getLayerPaddingMap(
  frameId: string
): Promise<Record<string, LayerDetailSummary>> {
  const details = await pb.collection("layer_details").getFullList<LayerDetail>({
    filter: `layer.frame = "${escapeFilterValue(frameId)}"`,
    fields: "layer,layout,component",
  })
  const map: Record<string, LayerDetailSummary> = {}
  for (const d of details) {
    const padding = d.layout?.padding
    const component = d.component
    if (!padding && !component) continue
    map[d.layer] = {
      ...(padding ? { padding } : {}),
      ...(component ? { component } : {}),
    }
  }
  return map
}

// ─── Foundations (single-tenant singleton; readable by all; designers write) ─

/** Fixed singleton key for this deploy. */
export const SHARED_FOUNDATIONS_SLUG = "default"

export async function getSharedFoundations(): Promise<Foundation | null> {
  if (!pb.authStore.isValid) return null
  try {
    return await pb.collection("foundations").getFirstListItem<Foundation>(
      `slug = "${SHARED_FOUNDATIONS_SLUG}"`,
      { requestKey: null },
    )
  } catch {
    return null
  }
}

/** Attempts at a read–merge–write of a shared row before giving up. */
const MAX_SAVE_ATTEMPTS = 3

/** The server refused a write because someone else saved first (see main.pb.js). */
function isConflict(err: unknown): boolean {
  return err instanceof ClientResponseError && err.status === 409
}

/**
 * Apply `change` to a shared row and save it, sending the `updated` time it
 * was read at. If the plugin or another tab saved in between, re-read the
 * row and apply the change again rather than overwrite their work.
 * `change` returns null when there is nothing to save.
 */
async function saveShared<T extends { id: string; updated: string }>(
  collection: string,
  row: T,
  change: (current: T) => Record<string, unknown> | null,
): Promise<T> {
  let current = row
  for (let attempt = 1; ; attempt++) {
    const body = change(current)
    if (!body) return current
    try {
      return await pb
        .collection(collection)
        .update<T>(current.id, { ...body, expected_updated: current.updated })
    } catch (err) {
      if (!isConflict(err) || attempt >= MAX_SAVE_ATTEMPTS) throw err
      current = await pb.collection(collection).getOne<T>(current.id, { requestKey: null })
    }
  }
}

export async function removeFoundationSource(
  foundation: Foundation,
  fileKey: string,
): Promise<Foundation> {
  return saveShared("foundations", foundation, (current) => {
    const result = removeFoundationSourceFromData(current.data, fileKey)
    if (!result.historyEntry) return null
    return {
      data: result.data,
      variables_count: result.counts.variables_count,
      styles_count: result.counts.styles_count,
    }
  })
}

// ─── Components library (singleton meta + library_components rows) ───────────

export const SHARED_COMPONENT_LIBRARIES_SLUG = "default"

export async function getSharedComponentLibrary(): Promise<ComponentLibrary | null> {
  if (!pb.authStore.isValid) return null
  try {
    return await pb
      .collection("component_libraries")
      .getFirstListItem<ComponentLibrary>(
        `slug = "${SHARED_COMPONENT_LIBRARIES_SLUG}"`,
        { requestKey: null },
      )
  } catch {
    return null
  }
}

export async function listLibraryComponents(): Promise<LibraryComponent[]> {
  if (!pb.authStore.isValid) return []
  return pb.collection("library_components").getFullList<LibraryComponent>({
    sort: "name",
    requestKey: null,
  })
}

/** Library components per filter, so the filter string stays short. */
const KEY_FILTER_CHUNK = 50

/** The library components with these keys, with only the fields a frame's
 *  Components tab shows. */
export async function listLibraryComponentsByKeys(
  keys: string[],
): Promise<LibraryComponent[]> {
  if (!pb.authStore.isValid || keys.length === 0) return []
  const components: LibraryComponent[] = []
  for (let i = 0; i < keys.length; i += KEY_FILTER_CHUNK) {
    const chunk = keys.slice(i, i + KEY_FILTER_CHUNK)
    components.push(
      ...(await pb.collection("library_components").getFullList<LibraryComponent>({
        filter: chunk.map((key) => `key = "${escapeFilterValue(key)}"`).join(" || "),
        fields: "id,collectionId,collectionName,key,name,kind,preview",
        requestKey: null,
      })),
    )
  }
  return components
}

export async function getLibraryComponentByKey(
  key: string,
): Promise<LibraryComponent | null> {
  if (!pb.authStore.isValid || !key) return null
  try {
    return await pb
      .collection("library_components")
      .getFirstListItem<LibraryComponent>(
        `key = "${escapeFilterValue(key)}"`,
        { requestKey: null },
      )
  } catch {
    return null
  }
}

/** A component's variants without their layers and specs, which can be
 *  megabytes each; see getLibraryComponentVariantSpecs. */
export async function listLibraryComponentVariants(
  libraryComponentId: string,
): Promise<LibraryComponentVariantRecord[]> {
  if (!pb.authStore.isValid || !libraryComponentId) return []
  return pb
    .collection("library_component_variants")
    .getFullList<LibraryComponentVariantRecord>({
      filter: `library_component = "${escapeFilterValue(libraryComponentId)}"`,
      fields:
        "id,collectionId,collectionName,library_component,key,name,properties,figma_node_id,is_default,preview,width,height",
      sort: "name",
      requestKey: null,
    })
}

/** The layers and per-layer specs of one variant. */
export async function getLibraryComponentVariantSpecs(
  variantId: string,
): Promise<Pick<LibraryComponentVariantRecord, "id" | "layers" | "layer_details">> {
  return pb
    .collection("library_component_variants")
    .getOne<LibraryComponentVariantRecord>(variantId, {
      fields: "id,layers,layer_details",
      requestKey: null,
    })
}

/** Requests per /api/batch call (settings.batch.maxRequests is 50). */
const BATCH_SIZE = 50

/** Delete the library component rows with these keys (their variants cascade). */
async function deleteLibraryComponentsByKeys(keys: string[]): Promise<void> {
  const ids: string[] = []
  for (let i = 0; i < keys.length; i += KEY_FILTER_CHUNK) {
    const chunk = keys.slice(i, i + KEY_FILTER_CHUNK)
    const rows = await pb.collection("library_components").getFullList<{ id: string }>({
      filter: chunk.map((key) => `key = "${escapeFilterValue(key)}"`).join(" || "),
      fields: "id",
      requestKey: null,
    })
    ids.push(...rows.map((r) => r.id))
  }
  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    const batch = pb.createBatch()
    for (const id of ids.slice(i, i + BATCH_SIZE)) {
      batch.collection("library_components").delete(id)
    }
    await batch.send({ requestKey: null })
  }
}

/**
 * Remove one Figma file's components from the catalogue. The catalogue row is
 * saved first (conflict-safe), then the file's component rows are deleted.
 */
export async function removeComponentLibrarySource(
  library: ComponentLibrary,
  fileKey: string,
): Promise<ComponentLibrary> {
  let deleteKeys: string[] = []
  const saved = await saveShared("component_libraries", library, (current) => {
    const result = removeComponentLibrarySourceFromData(current.data, fileKey)
    deleteKeys = result.deleteKeys
    if (!result.historyEntry) return null
    return { data: result.data, components_count: result.componentsCount }
  })
  if (deleteKeys.length > 0) await deleteLibraryComponentsByKeys(deleteKeys)
  return saved
}

export interface ComponentUsage {
  layerId: string
  layerName: string
  frameId: string
  frameName: string
  pageName?: string
  projectId: string
  projectName: string
  variantProperties?: Record<string, string>
}

type UsageDetail = Pick<LayerDetail, "component"> & {
  expand?: {
    layer?: Pick<Layer, "id" | "name"> & {
      expand?: {
        frame?: Pick<Frame, "id" | "name" | "page_name" | "project"> & {
          expand?: { project?: Pick<Project, "id" | "name"> }
        }
      }
    }
  }
}

/** Projects per filter, so the filter string stays short. */
const PROJECT_FILTER_CHUNK = 40

/** Id of the latest version of every screen in these projects. */
async function latestFrameIds(projectIds: string[]): Promise<Set<string>> {
  const latest = new Map<string, Pick<Frame, "id" | "created">>()
  for (let i = 0; i < projectIds.length; i += PROJECT_FILTER_CHUNK) {
    const chunk = projectIds.slice(i, i + PROJECT_FILTER_CHUNK)
    const frames = await pb
      .collection("frames")
      .getFullList<Pick<Frame, "id" | "project" | "name" | "created">>({
        filter: chunk.map(projectFilter).join(" || "),
        fields: "id,project,name,created",
        requestKey: null,
      })
    for (const frame of frames) {
      const screen = `${frame.project}::${frame.name}`
      const prev = latest.get(screen)
      if (!prev || new Date(frame.created).getTime() >= new Date(prev.created).getTime()) {
        latest.set(screen, frame)
      }
    }
  }
  return new Set([...latest.values()].map((f) => f.id))
}

/**
 * Find published layer usages of a catalog component on the latest version of
 * each screen. Matches mainComponentKey, componentSetKey or componentKey on
 * layer_details.component. Two queries: the matching layers with their frame
 * and project, then the screens of those projects to tell which is latest.
 */
export async function findComponentUsages(componentKey: string): Promise<ComponentUsage[]> {
  if (!componentKey) return []

  const escaped = escapeFilterValue(componentKey)
  const filter = [
    `component.mainComponentKey = "${escaped}"`,
    `component.componentSetKey = "${escaped}"`,
    `component.componentKey = "${escaped}"`,
  ].join(" || ")

  const details = await pb.collection("layer_details").getFullList<UsageDetail>({
    filter,
    expand: "layer.frame.project",
    fields: [
      "component",
      "expand.layer.id",
      "expand.layer.name",
      "expand.layer.expand.frame.id",
      "expand.layer.expand.frame.name",
      "expand.layer.expand.frame.page_name",
      "expand.layer.expand.frame.project",
      "expand.layer.expand.frame.expand.project.id",
      "expand.layer.expand.frame.expand.project.name",
    ].join(","),
    requestKey: null,
  })
  if (details.length === 0) return []

  const projectIds = [
    ...new Set(
      details.flatMap((d) => d.expand?.layer?.expand?.frame?.project ?? []),
    ),
  ]
  const latest = await latestFrameIds(projectIds)

  const usages: ComponentUsage[] = []
  for (const detail of details) {
    const layer = detail.expand?.layer
    const frame = layer?.expand?.frame
    if (!layer || !frame || !latest.has(frame.id)) continue
    usages.push({
      layerId: layer.id,
      layerName: layer.name,
      frameId: frame.id,
      frameName: frame.name,
      pageName: frame.page_name,
      projectId: frame.project,
      projectName: frame.expand?.project?.name ?? "Project",
      variantProperties: detail.component?.variantProperties,
    })
  }

  usages.sort((a, b) => {
    const p = a.projectName.localeCompare(b.projectName)
    if (p !== 0) return p
    return a.frameName.localeCompare(b.frameName)
  })
  return usages
}

// ─── Server setup (designers only) ──────────────────────────
export interface ServerSetup {
  appUrl: string
  microsoft: boolean
  password: boolean
  allowedEmailDomains: string[]
  smtp: boolean
  /** Backup cron expression, or "" when backups aren't scheduled. */
  backups: string
  s3Backups: boolean
  s3Storage: boolean
  rateLimits: boolean
  trustedProxy: boolean
  privateFiles: boolean
  keepVersions: number
  superusers: number
}

export async function getServerSetup(): Promise<ServerSetup> {
  return pb.send<ServerSetup>("/api/design-handoff/setup", { requestKey: null })
}

// ─── Feedback (create by any authed user; Admin reads in PocketBase) ─
export async function createFeedback(data: {
  type: FeedbackType
  message: string
  page?: string
}): Promise<Feedback> {
  const author = currentUserId()
  return pb.collection("feedback").create<Feedback>({
    author,
    type: data.type,
    message: data.message,
    page: data.page,
  })
}

// ─── Webhooks ───────────────────────────────────────────────
export * from "./webhooks"
