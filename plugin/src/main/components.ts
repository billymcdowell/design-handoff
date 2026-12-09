/// <reference types="@figma/plugin-typings" />

// ─── Component library sync: local COMPONENT / COMPONENT_SET → PocketBase ───
// Extraction runs in two steps so unchanged components cost no PNG exports:
// 1. extractComponentStructure() reads layers, specs, tokens and a visual
//    fingerprint, and hashes them;
// 2. exportPreviews() renders PNGs only for components and variants whose
//    hash differs from what the server has.

import type { Layer, LayerDetail, TokenRef } from "../types"
import { isNodeVisibleInFrame, nodeToLayer, nodeToLayerDetail } from "./cssEngine"
import { fnv1aHex, stableStringify } from "./hash"
import { getStyle, getVariable } from "./lookups"
import { resolvePageName } from "./publish"

const HISTORY_CAP = 50
export const COMPONENT_LIBRARIES_DATA_VERSION = 1 as const
/** Bump to force every component to re-sync when the hash inputs change. */
const HASH_VERSION = "s2"

export interface LibraryComponentVariant {
  key: string
  name: string
  properties: Record<string, string>
  figma_node_id: string
}

/** Flattened overlay row persisted on library_component_variants.layers */
export interface ExtractedVariantLayer {
  id: string
  parent?: string
  name: string
  type: string
  x: number
  y: number
  width: number
  height: number
  clickable: boolean
  sort_order: number
  figma_node_id: string
}

export interface ExtractedVariantLayerDetail {
  layout: LayerDetail["layout"]
  styles: LayerDetail["styles"]
  typography: LayerDetail["typography"]
  code: LayerDetail["code"]
  component?: LayerDetail["component"]
}

export interface ExtractedLibraryComponentVariant {
  key: string
  name: string
  properties: Record<string, string>
  figma_node_id: string
  is_default: boolean
  width: number
  height: number
  layers: ExtractedVariantLayer[]
  layer_details: Record<string, ExtractedVariantLayerDetail>
  content_hash: string
  node: ComponentNode
  /** Set by exportPreviews() when the preview needs uploading. */
  previewBytes?: Uint8Array
  previewFileName: string
}

export interface ExtractedLibraryComponent {
  key: string
  name: string
  kind: "COMPONENT" | "COMPONENT_SET"
  figma_node_id: string
  page_name: string
  hidden: boolean
  description: string
  /** Slim summary mirrored to library_components.variants */
  variants: LibraryComponentVariant[]
  /** Full per-variant preview + inspect payload */
  variantPayloads: ExtractedLibraryComponentVariant[]
  tokens_used: TokenRef[]
  content_hash: string
  previewFileName: string
}

export function isHiddenName(name: string | undefined | null): boolean {
  if (!name) return false
  const trimmed = name.trim()
  return trimmed.startsWith(".") || trimmed.startsWith("_")
}

export interface ComponentLibrarySourceMeta {
  fileKey: string
  fileName: string
  updatedAt: string
  componentKeys: string[]
}

export interface ComponentLibraryHistoryItemRef {
  key: string
  name: string
  kind: "COMPONENT" | "COMPONENT_SET"
}

export interface ComponentLibraryHistorySummary {
  kind: "initial" | "diff" | "source_removed"
  added: ComponentLibraryHistoryItemRef[]
  removed: ComponentLibraryHistoryItemRef[]
  changed: ComponentLibraryHistoryItemRef[]
  counts?: { components: number }
}

export interface ComponentLibraryHistoryEntry {
  id: string
  at: string
  fileKey: string
  fileName: string
  summary: ComponentLibraryHistorySummary
}

export interface ComponentLibrariesStoredData {
  version: 1
  sources: Record<string, ComponentLibrarySourceMeta>
  history: ComponentLibraryHistoryEntry[]
}

function emptyStoredData(): ComponentLibrariesStoredData {
  return {
    version: COMPONENT_LIBRARIES_DATA_VERSION,
    sources: {},
    history: [],
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function historyId(): string {
  return `clh_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

export function normalizeComponentLibrariesData(
  raw: unknown,
): ComponentLibrariesStoredData {
  if (!isPlainObject(raw) || raw.version !== COMPONENT_LIBRARIES_DATA_VERSION) {
    return emptyStoredData()
  }
  const sources: Record<string, ComponentLibrarySourceMeta> = {}
  if (isPlainObject(raw.sources)) {
    for (const [key, value] of Object.entries(raw.sources)) {
      if (!isPlainObject(value)) continue
      const componentKeys = Array.isArray(value.componentKeys)
        ? value.componentKeys.filter((k): k is string => typeof k === "string")
        : []
      sources[key] = {
        fileKey: typeof value.fileKey === "string" ? value.fileKey : key,
        fileName: typeof value.fileName === "string" ? value.fileName : key,
        updatedAt:
          typeof value.updatedAt === "string"
            ? value.updatedAt
            : new Date().toISOString(),
        componentKeys,
      }
    }
  }
  const history: ComponentLibraryHistoryEntry[] = Array.isArray(raw.history)
    ? (raw.history as ComponentLibraryHistoryEntry[]).filter(
        (entry) => entry && typeof entry === "object" && typeof entry.id === "string",
      )
    : []
  return { version: 1, sources, history }
}

async function resolveStyleRef(styleId: string | typeof figma.mixed): Promise<TokenRef | undefined> {
  if (!styleId || styleId === figma.mixed || typeof styleId !== "string") return undefined
  const style = await getStyle(styleId)
  return style ? { id: style.id, name: style.name } : undefined
}

async function resolveVariableAlias(alias: VariableAlias | undefined | null): Promise<TokenRef | undefined> {
  if (!alias || alias.type !== "VARIABLE_ALIAS" || !alias.id) return undefined
  const variable = await getVariable(alias.id)
  return variable ? { id: variable.id, name: variable.name } : undefined
}

async function collectTokensUsed(root: SceneNode): Promise<TokenRef[]> {
  const byId = new Map<string, TokenRef>()
  const pending: Array<Promise<TokenRef | undefined>> = []

  function visit(node: SceneNode) {
    if ("fillStyleId" in node) pending.push(resolveStyleRef(node.fillStyleId))
    if ("strokeStyleId" in node) pending.push(resolveStyleRef(node.strokeStyleId))
    if ("effectStyleId" in node) pending.push(resolveStyleRef(node.effectStyleId))
    if ("gridStyleId" in node) pending.push(resolveStyleRef(node.gridStyleId))
    if (node.type === "TEXT") pending.push(resolveStyleRef(node.textStyleId))

    if ("boundVariables" in node && node.boundVariables) {
      for (const value of Object.values(node.boundVariables)) {
        if (!value) continue
        for (const alias of Array.isArray(value) ? value : [value]) {
          pending.push(resolveVariableAlias(alias as VariableAlias))
        }
      }
    }
    for (const key of ["fills", "strokes"] as const) {
      if (key in node) {
        const paints = (node as GeometryMixin)[key]
        if (!Array.isArray(paints)) continue
        for (const paint of paints) {
          if (paint && typeof paint === "object" && "boundVariables" in paint) {
            pending.push(resolveVariableAlias((paint as SolidPaint).boundVariables?.color))
          }
        }
      }
    }
    if ("children" in node) {
      for (const child of node.children) visit(child)
    }
  }

  visit(root)
  for (const ref of await Promise.all(pending)) {
    if (ref) byId.set(ref.id, ref)
  }
  return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name))
}

export interface LibraryRootEntry {
  node: ComponentNode | ComponentSetNode
  pageName: string
}

/** Top-level library entries: COMPONENT_SETs and standalone COMPONENTs. */
export async function findLibraryRoots(): Promise<LibraryRootEntry[]> {
  // manifest.json uses documentAccess: "dynamic-page", so pages must be
  // loaded before searching them.
  await figma.loadAllPagesAsync()
  // eslint-disable-next-line @figma/figma-plugins/dynamic-page-find-method-advice -- pages are loaded just above
  const nodes = figma.root.findAllWithCriteria({ types: ["COMPONENT_SET", "COMPONENT"] })
  const roots: LibraryRootEntry[] = []
  for (const node of nodes) {
    if (node.type === "COMPONENT" && node.parent?.type === "COMPONENT_SET") continue
    roots.push({ node, pageName: resolvePageName(node) || "" })
  }
  return roots
}

function variantPropertiesOf(component: ComponentNode): Record<string, string> {
  // Figma throws when the parent COMPONENT_SET has existing errors.
  try {
    if (!component.variantProperties) return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(component.variantProperties)) {
      out[k] = String(v)
    }
    return out
  } catch {
    return {}
  }
}

function flattenVariantLayers(tree: Layer[]): ExtractedVariantLayer[] {
  const out: ExtractedVariantLayer[] = []

  function walk(nodes: Layer[], parentId: string | undefined) {
    nodes.forEach((layer, siblingIndex) => {
      out.push({
        id: layer.id,
        ...(parentId ? { parent: parentId } : {}),
        name: layer.name,
        type: layer.type,
        x: layer.x,
        y: layer.y,
        width: layer.width,
        height: layer.height,
        clickable: layer.clickable,
        sort_order: siblingIndex,
        figma_node_id: layer.id,
      })
      if (layer.children && layer.children.length > 0) {
        walk(layer.children, layer.id)
      }
    })
  }

  walk(tree, undefined)
  return out
}

async function collectLayerDetailsRecursively(
  node: SceneNode,
  root: SceneNode,
  sink: Record<string, ExtractedVariantLayerDetail>,
): Promise<void> {
  if (!isNodeVisibleInFrame(node, root)) return

  const detail = await nodeToLayerDetail(node, root)
  if (detail) {
    sink[detail.id] = {
      layout: detail.layout,
      styles: detail.styles,
      typography: detail.typography,
      code: detail.code,
      ...(detail.component ? { component: detail.component } : {}),
    }
  }

  if ("children" in node && node.children.length > 0) {
    await Promise.all(node.children.map((child) => collectLayerDetailsRecursively(child, root, sink)))
  }
}

/**
 * What the preview looks like, beyond the specs: paints (image hashes,
 * gradients), effects and vector paths. Cheap to read, unlike a PNG export.
 */
function visualFingerprint(root: SceneNode): string {
  const parts: unknown[] = []
  function visit(node: SceneNode) {
    const entry: Record<string, unknown> = { id: node.id, visible: node.visible }
    for (const key of ["fills", "strokes", "effects", "opacity", "blendMode", "rotation", "strokeWeight", "cornerRadius"]) {
      if (key in node) entry[key] = (node as unknown as Record<string, unknown>)[key]
    }
    if (node.type === "VECTOR") entry.paths = node.vectorPaths
    if (node.type === "TEXT") entry.characters = node.characters
    parts.push(entry)
    if ("children" in node) {
      for (const child of node.children) visit(child)
    }
  }
  visit(root)
  return fnv1aHex(stableStringify(parts))
}

function keyOf(node: ComponentNode | ComponentSetNode): string {
  try {
    return node.key
  } catch {
    return node.id
  }
}

async function extractVariantStructure(
  component: ComponentNode,
  isDefault: boolean,
): Promise<ExtractedLibraryComponentVariant> {
  const key = keyOf(component)
  const width = Math.round(component.width)
  const height = Math.round(component.height)

  const visibleChildren =
    "children" in component ? component.children.filter((child) => isNodeVisibleInFrame(child, component)) : []
  const layersTree = visibleChildren
    .map((child) => nodeToLayer(child, component))
    .filter((l): l is Layer => l !== null)
  const layers = flattenVariantLayers(layersTree)
  const layer_details: Record<string, ExtractedVariantLayerDetail> = {}
  await Promise.all(visibleChildren.map((child) => collectLayerDetailsRecursively(child, component, layer_details)))

  const properties = variantPropertiesOf(component)
  const content_hash = `${HASH_VERSION}_${fnv1aHex(
    stableStringify({ key, name: component.name, properties, width, height, layers, layer_details }),
  )}_${visualFingerprint(component)}`

  return {
    key,
    name: component.name,
    properties,
    figma_node_id: component.id,
    is_default: isDefault,
    width,
    height,
    layers,
    layer_details,
    content_hash,
    node: component,
    previewFileName: `${key.slice(0, 24)}.png`,
  }
}

/** Reads one library entry without exporting any images. */
export async function extractComponentStructure(
  node: ComponentNode | ComponentSetNode,
  pageName: string,
): Promise<ExtractedLibraryComponent> {
  const kind: "COMPONENT" | "COMPONENT_SET" = node.type === "COMPONENT_SET" ? "COMPONENT_SET" : "COMPONENT"
  const description = typeof node.description === "string" ? node.description : ""
  const resolvedPage = pageName || resolvePageName(node) || "Uncategorized"
  const hidden = isHiddenName(node.name) || isHiddenName(resolvedPage)

  let nodeKey: string
  try {
    nodeKey = node.key
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new Error(`Cannot read key for “${node.name}”: ${message}`)
  }

  let componentNodes: ComponentNode[]
  let defaultKey = ""
  if (node.type === "COMPONENT_SET") {
    componentNodes = node.children.filter((c): c is ComponentNode => c.type === "COMPONENT")
    try {
      if (node.defaultVariant) defaultKey = keyOf(node.defaultVariant)
    } catch {
      /* fall through to the first child */
    }
    if (!defaultKey && componentNodes[0]) defaultKey = keyOf(componentNodes[0])
  } else {
    componentNodes = [node]
    defaultKey = nodeKey
  }

  const variantPayloads: ExtractedLibraryComponentVariant[] = []
  for (const child of componentNodes) {
    variantPayloads.push(await extractVariantStructure(child, keyOf(child) === defaultKey))
  }
  if (variantPayloads.length > 0 && !variantPayloads.some((v) => v.is_default)) {
    variantPayloads[0].is_default = true
  }

  const variants: LibraryComponentVariant[] = variantPayloads.map((v) => ({
    key: v.key,
    name: v.name,
    properties: v.properties,
    figma_node_id: v.figma_node_id,
  }))
  const tokens_used = await collectTokensUsed(node)
  const content_hash = `${HASH_VERSION}_${fnv1aHex(
    stableStringify({
      name: node.name,
      kind,
      description,
      page_name: resolvedPage,
      hidden,
      variants,
      variantHashes: variantPayloads.map((v) => v.content_hash),
      tokens_used,
    }),
  )}`

  return {
    key: nodeKey,
    name: node.name,
    kind,
    figma_node_id: node.id,
    page_name: resolvedPage,
    hidden,
    description,
    variants,
    variantPayloads,
    tokens_used,
    content_hash,
    previewFileName: `${nodeKey.slice(0, 24)}.png`,
  }
}

/** The variant whose preview stands for the whole component. */
export function defaultVariantOf(component: ExtractedLibraryComponent): ExtractedLibraryComponentVariant | undefined {
  return component.variantPayloads.find((v) => v.is_default) ?? component.variantPayloads[0]
}

/** Renders 2× PNG previews for the given variants (in place). */
export async function exportPreviews(variants: ExtractedLibraryComponentVariant[]): Promise<void> {
  for (const variant of variants) {
    if (variant.previewBytes) continue
    variant.previewBytes = await variant.node.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: 2 } })
  }
}

export interface ExistingLibraryComponentRow {
  id: string
  key: string
  name: string
  kind: "COMPONENT" | "COMPONENT_SET"
  content_hash?: string
}

export interface ComponentSyncPlan {
  toCreate: ExtractedLibraryComponent[]
  toUpdate: Array<{ existingId: string; component: ExtractedLibraryComponent }>
  toDelete: ExistingLibraryComponentRow[]
  /** First sync of this file. */
  isInitial: boolean
  /** Nothing to write. */
  unchanged: boolean
}

export function itemRef(c: { key: string; name: string; kind: "COMPONENT" | "COMPONENT_SET" }): ComponentLibraryHistoryItemRef {
  return { key: c.key, name: c.name, kind: c.kind }
}

/**
 * Which rows to create, update and delete. `keepKeys` are components that
 * exist in the file but couldn't be read this time; their rows are left alone.
 */
export function planComponentSync(args: {
  existingMetaRaw: unknown
  existingRows: ExistingLibraryComponentRow[]
  fileKey: string
  extracted: ExtractedLibraryComponent[]
  keepKeys?: Set<string>
}): ComponentSyncPlan {
  const base = normalizeComponentLibrariesData(args.existingMetaRaw)
  const existingByKey = new Map(args.existingRows.map((r) => [r.key, r]))
  const extractedKeys = new Set(args.extracted.map((c) => c.key))
  const keep = args.keepKeys ?? new Set<string>()

  const toCreate: ExtractedLibraryComponent[] = []
  const toUpdate: ComponentSyncPlan["toUpdate"] = []
  for (const component of args.extracted) {
    const prev = existingByKey.get(component.key)
    if (!prev) toCreate.push(component)
    else if (prev.content_hash !== component.content_hash) toUpdate.push({ existingId: prev.id, component })
  }
  const toDelete = args.existingRows.filter((row) => !extractedKeys.has(row.key) && !keep.has(row.key))

  const isInitial = !base.sources[args.fileKey]
  return {
    toCreate,
    toUpdate,
    toDelete,
    isInitial,
    unchanged: !isInitial && toCreate.length === 0 && toUpdate.length === 0 && toDelete.length === 0,
  }
}

function countKeys(sources: Record<string, ComponentLibrarySourceMeta>): number {
  const allKeys = new Set<string>()
  for (const src of Object.values(sources)) {
    for (const k of src.componentKeys) allKeys.add(k)
  }
  return allKeys.size
}

/**
 * Writes this file's slice into the shared meta row read as `existingMetaRaw`
 * and appends a history entry. Re-run on fresh data after a save conflict.
 */
export function applySourceToMeta(
  existingMetaRaw: unknown,
  source: {
    fileKey: string
    fileName: string
    componentKeys: string[]
    isInitial: boolean
    added: ComponentLibraryHistoryItemRef[]
    removed: ComponentLibraryHistoryItemRef[]
    changed: ComponentLibraryHistoryItemRef[]
  },
): { data: ComponentLibrariesStoredData; historyEntry: ComponentLibraryHistoryEntry; componentsCount: number } {
  const base = normalizeComponentLibrariesData(existingMetaRaw)
  const sources = {
    ...base.sources,
    [source.fileKey]: {
      fileKey: source.fileKey,
      fileName: source.fileName,
      updatedAt: new Date().toISOString(),
      componentKeys: source.componentKeys,
    },
  }
  const historyEntry: ComponentLibraryHistoryEntry = {
    id: historyId(),
    at: new Date().toISOString(),
    fileKey: source.fileKey,
    fileName: source.fileName,
    summary: {
      kind: source.isInitial ? "initial" : "diff",
      added: source.added,
      removed: source.removed,
      changed: source.changed,
      counts: { components: source.componentKeys.length },
    },
  }
  return {
    data: { version: 1, sources, history: [...base.history, historyEntry].slice(-HISTORY_CAP) },
    historyEntry,
    componentsCount: countKeys(sources),
  }
}

export function removeComponentLibrarySource(
  existingMetaRaw: unknown,
  fileKey: string,
  /** Keys that belonged to this source (from meta or caller). */
  keysToRemove: string[],
): {
  data: ComponentLibrariesStoredData
  historyEntry: ComponentLibraryHistoryEntry | null
  deleteKeys: string[]
  componentsCount: number
} {
  const base = normalizeComponentLibrariesData(existingMetaRaw)
  const prev = base.sources[fileKey]
  if (!prev) {
    const allKeys = new Set<string>()
    for (const src of Object.values(base.sources)) {
      for (const k of src.componentKeys) allKeys.add(k)
    }
    return {
      data: base,
      historyEntry: null,
      deleteKeys: [],
      componentsCount: allKeys.size,
    }
  }

  const sources = { ...base.sources }
  delete sources[fileKey]

  const deleteKeys = keysToRemove.length > 0 ? keysToRemove : prev.componentKeys
  const historyEntry: ComponentLibraryHistoryEntry = {
    id: historyId(),
    at: new Date().toISOString(),
    fileKey,
    fileName: prev.fileName,
    summary: {
      kind: "source_removed",
      added: [],
      removed: deleteKeys.map((key) => ({
        key,
        name: key,
        kind: "COMPONENT" as const,
      })),
      changed: [],
      counts: { components: 0 },
    },
  }
  const history = [...base.history, historyEntry].slice(-HISTORY_CAP)

  const allKeys = new Set<string>()
  for (const src of Object.values(sources)) {
    for (const k of src.componentKeys) allKeys.add(k)
  }

  return {
    data: { version: 1, sources, history },
    historyEntry,
    deleteKeys,
    componentsCount: allKeys.size,
  }
}

export function formatComponentHistorySummary(
  summary: ComponentLibraryHistorySummary,
): string {
  if (summary.kind === "initial") {
    const n = summary.counts?.components ?? summary.added.length
    return `initial sync (${n} component${n === 1 ? "" : "s"})`
  }
  if (summary.kind === "source_removed") {
    return "source removed"
  }
  const parts: string[] = []
  if (summary.added.length) parts.push(`+${summary.added.length}`)
  if (summary.removed.length) parts.push(`-${summary.removed.length}`)
  if (summary.changed.length) parts.push(`~${summary.changed.length}`)
  return parts.length > 0 ? parts.join(" ") : "updated"
}
