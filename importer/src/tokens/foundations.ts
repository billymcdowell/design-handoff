// Pure port of plugin/src/main/foundational.ts (which can't be imported: it
// references Figma typings). Mirrors, with identical behaviour:
//   HISTORY_CAP, FOUNDATIONS_DATA_VERSION, emptyStoredData, normalizeFoundationsData,
//   findCatalogToken, resolveSemanticValue, applyCatalogResolution, flattenCatalog,
//   countCatalogTokens, diffSourceTokens (+ its helpers), summaryHasChanges,
//   makeHistoryId, and the history logic of syncFoundationsData.
// Not ported: buildSourceTokens (Figma-specific), removeFoundationSource.
// Plus the Zeplin-specific pieces: mergeFoundationSource and writeFoundations.

import type PocketBase from "pocketbase"
import type {
  FoundationAliasStep,
  FoundationHistoryChangedItem,
  FoundationHistoryEntry,
  FoundationHistoryFieldChange,
  FoundationHistoryItemRef,
  FoundationHistorySummary,
  FoundationResolvedModeValue,
  FoundationSemanticValue,
  FoundationSource,
  FoundationsStoredData,
  FoundationToken,
} from "./types.js"

export const HISTORY_CAP = 50
export const FOUNDATIONS_DATA_VERSION = 2 as const
export const FOUNDATIONS_SLUG = "default"

function emptyStoredData(): FoundationsStoredData {
  return {
    version: FOUNDATIONS_DATA_VERSION,
    sources: {},
    catalog: {},
    history: [],
  }
}
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}
const ALIAS_MAX_DEPTH = 20

/** Normalize token path names for fuzzy alias matching (`Orange/9` ≈ `Orange 9`). */
function normalizeTokenName(name: string): string {
  return name.trim().toLowerCase().replace(/[/\s_-]+/g, "/")
}

/**
 * Look up a token by Figma id, stable library key, or (last resort) unique name.
 * Cross-file library aliases use different Variable.ids but share Variable.key.
 */
export function findCatalogToken(
  catalog: Record<string, FoundationToken>,
  figmaId: string,
  opts?: { key?: string | null; name?: string | null },
): FoundationToken | null {
  if (figmaId) {
    const direct = catalog[figmaId]
    if (direct) return direct
    for (const token of Object.values(catalog)) {
      if (token.sourceId === figmaId || token.id === figmaId) return token
    }
    for (const [key, token] of Object.entries(catalog)) {
      if (key.endsWith(`:${figmaId}`)) return token
    }
  }

  const aliasKey = opts?.key?.trim()
  if (aliasKey) {
    for (const token of Object.values(catalog)) {
      if (token.key && token.key === aliasKey) return token
    }
  }

  const aliasName = opts?.name?.trim()
  if (aliasName) {
    const needle = normalizeTokenName(aliasName)
    const matches = Object.values(catalog).filter(
      (token) => normalizeTokenName(token.name) === needle,
    )
    // Also allow catalog display names with "File / Name" prefix.
    const matchesPrefixed = Object.values(catalog).filter((token) => {
      const parts = token.name.split(" / ")
      const leaf = parts[parts.length - 1] ?? token.name
      return normalizeTokenName(leaf) === needle
    })
    const unique =
      matches.length === 1
        ? matches[0]
        : matchesPrefixed.length === 1
          ? matchesPrefixed[0]
          : null
    if (unique) return unique
  }

  return null
}

function pickModeValue(
  token: FoundationToken,
  preferredModeId: string | null,
  preferredModeName: string | null,
): FoundationSemanticValue | undefined {
  const values = token.valuesByMode
  if (values) {
    if (preferredModeId && values[preferredModeId]) {
      return values[preferredModeId]
    }
    if (preferredModeName && token.modes) {
      const match = token.modes.find((m) => m.name === preferredModeName)
      if (match && values[match.modeId]) return values[match.modeId]
    }
    const first = Object.values(values)[0]
    if (first) return first
  }
  return token.value
}

function cssFromSemantic(value: FoundationSemanticValue | undefined): string | undefined {
  if (!value) return undefined
  switch (value.kind) {
    case "color":
      return value.css || value.hex
    case "paint":
      return value.css ? `background-color: ${value.css}` : undefined
    case "number":
      return `${value.value}px`
    case "shadow":
    case "shadows":
      return undefined
    default:
      return undefined
  }
}

/**
 * Walk alias chains across the merged catalog. Mode ids are matched by name
 * when jumping between collections/files.
 */
export function resolveSemanticValue(
  catalog: Record<string, FoundationToken>,
  start: FoundationSemanticValue | undefined,
  preferredModeId: string | null,
  preferredModeName: string | null,
): FoundationResolvedModeValue | undefined {
  if (!start) return undefined
  if (start.kind !== "alias") {
    return { value: start, aliasChain: [] }
  }

  const aliasChain: FoundationAliasStep[] = []
  let current: FoundationSemanticValue = start
  let modeId = preferredModeId
  let modeName = preferredModeName
  const visited = new Set<string>()

  for (let depth = 0; depth < ALIAS_MAX_DEPTH; depth += 1) {
    if (current.kind !== "alias") {
      return { value: current, aliasChain }
    }
    const aliasId = current.aliasId
    if (visited.has(aliasId)) {
      return { value: current, aliasChain, unresolved: true }
    }
    visited.add(aliasId)
    const target = findCatalogToken(catalog, aliasId, {
      key: current.aliasKey,
      name: current.aliasName,
    })
    if (!target) {
      aliasChain.push({ id: aliasId, name: current.aliasName })
      return { value: current, aliasChain, unresolved: true }
    }
    aliasChain.push({
      id: target.id,
      name: target.name || current.aliasName,
    })

    const next = pickModeValue(target, modeId, modeName)
    if (!next) {
      return { value: current, aliasChain, unresolved: true }
    }

    // Prefer continuing with the target's matched mode for deeper hops.
    if (modeName && target.modes) {
      const match = target.modes.find((m) => m.name === modeName)
      if (match) modeId = match.modeId
    } else if (target.modes && target.modes.length > 0) {
      const match =
        (modeId && target.modes.find((m) => m.modeId === modeId)) ||
        target.modes[0]
      modeId = match.modeId
      modeName = match.name
    }

    current = next
  }

  return { value: current, aliasChain, unresolved: true }
}

/** Attach resolvedByMode / resolved on every catalog token. */
export function applyCatalogResolution(
  catalog: Record<string, FoundationToken>,
): Record<string, FoundationToken> {
  const out: Record<string, FoundationToken> = {}

  for (const [id, token] of Object.entries(catalog)) {
    const resolvedByMode: Record<string, FoundationResolvedModeValue> = {}
    if (token.valuesByMode && token.modes && token.modes.length > 0) {
      for (const mode of token.modes) {
        const raw = token.valuesByMode[mode.modeId]
        const resolved = resolveSemanticValue(
          catalog,
          raw,
          mode.modeId,
          mode.name,
        )
        if (resolved) resolvedByMode[mode.modeId] = resolved
      }
    } else if (token.valuesByMode) {
      for (const [modeId, raw] of Object.entries(token.valuesByMode)) {
        const modeName =
          token.modes?.find((m) => m.modeId === modeId)?.name ?? null
        const resolved = resolveSemanticValue(catalog, raw, modeId, modeName)
        if (resolved) resolvedByMode[modeId] = resolved
      }
    }

    let resolved: FoundationResolvedModeValue | undefined
    if (token.value) {
      resolved = resolveSemanticValue(catalog, token.value, null, null)
    } else if (Object.keys(resolvedByMode).length > 0) {
      resolved = Object.values(resolvedByMode)[0]
    }

    const leaf = resolved?.unresolved ? undefined : resolved?.value
    const derivedCss = cssFromSemantic(leaf)

    out[id] = {
      ...token,
      ...(Object.keys(resolvedByMode).length > 0 ? { resolvedByMode } : {}),
      ...(resolved ? { resolved } : {}),
      ...(derivedCss ? { css: derivedCss } : token.css ? { css: token.css } : {}),
    }
  }

  return out
}

/**
 * Rebuild flat catalog from all sources; prefix colliding *display names*
 * across files. Catalog keys are always Figma variable/style ids (never names),
 * so a rename updates the same token entry instead of creating a duplicate.
 */
export function flattenCatalog(
  sources: Record<string, FoundationSource>,
): Record<string, FoundationToken> {
  const catalog: Record<string, FoundationToken> = {}
  const entries = Object.values(sources)
  const multiFile = entries.length > 1

  const nameCounts = new Map<string, number>()
  for (const source of entries) {
    for (const token of Object.values(source.tokens)) {
      nameCounts.set(token.name, (nameCounts.get(token.name) ?? 0) + 1)
    }
  }

  for (const source of entries) {
    for (const token of Object.values(source.tokens)) {
      const collided = multiFile && (nameCounts.get(token.name) ?? 0) > 1
      const displayName = collided
        ? `${source.fileName} / ${token.name}`
        : token.name
      const originalId = token.sourceId ?? token.id
      // Catalog key: keep token id; if same Figma id appears in two files (rare),
      // namespace with fileKey.
      const catalogId =
        catalog[originalId] && catalog[originalId].sourceFileKey !== source.fileKey
          ? `${source.fileKey}:${originalId}`
          : originalId
      catalog[catalogId] = {
        ...token,
        id: catalogId,
        name: displayName,
        ...(catalogId !== originalId ? { sourceId: originalId } : {}),
      }
    }
  }

  return applyCatalogResolution(catalog)
}

export function countCatalogTokens(catalog: Record<string, FoundationToken>): {
  variables_count: number
  styles_count: number
} {
  let variables_count = 0
  let styles_count = 0
  for (const token of Object.values(catalog)) {
    if (token.origin === "variable") variables_count += 1
    else styles_count += 1
  }
  return { variables_count, styles_count }
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`
  }
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`
}

function semanticFingerprint(token: FoundationToken): string {
  return stableStringify({
    name: token.name,
    category: token.category,
    numberKind: token.numberKind ?? null,
    collectionName: token.collectionName ?? null,
    modes: token.modes ?? null,
    valuesByMode: token.valuesByMode ?? null,
    value: token.value ?? null,
    css: token.css ?? null,
  })
}

function itemRef(token: FoundationToken): FoundationHistoryItemRef {
  return { id: token.id, name: token.name, category: token.category }
}

function pushChange(
  changes: FoundationHistoryFieldChange[],
  path: string,
  before: unknown,
  after: unknown,
) {
  if (stableStringify(before) === stableStringify(after)) return
  changes.push({ path, before, after })
}

/** Diff semantic objects into leaf paths (e.g. value.blur) instead of whole JSON. */
function pushSemanticDiff(
  changes: FoundationHistoryFieldChange[],
  path: string,
  before: unknown,
  after: unknown,
) {
  const beforeObj =
    before && typeof before === "object" && !Array.isArray(before)
      ? (before as Record<string, unknown>)
      : null
  const afterObj =
    after && typeof after === "object" && !Array.isArray(after)
      ? (after as Record<string, unknown>)
      : null

  if (
    beforeObj &&
    afterObj &&
    typeof beforeObj.kind === "string" &&
    beforeObj.kind === afterObj.kind
  ) {
    const keys = new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)])
    keys.delete("kind")
    let nested = false
    for (const key of keys) {
      const b = beforeObj[key] ?? null
      const a = afterObj[key] ?? null
      if (stableStringify(b) === stableStringify(a)) continue
      // Nested array/object (shadows[], paints[]) — stringify readable leaf if primitive-ish
      if (
        b &&
        a &&
        typeof b === "object" &&
        typeof a === "object" &&
        !Array.isArray(b) &&
        !Array.isArray(a) &&
        !("kind" in (b as object))
      ) {
        pushSemanticDiff(changes, `${path}.${key}`, b, a)
      } else {
        pushChange(changes, `${path}.${key}`, b, a)
      }
      nested = true
    }
    if (nested) return
  }

  pushChange(changes, path, before, after)
}

function diffTokenFields(
  prev: FoundationToken,
  next: FoundationToken,
): FoundationHistoryFieldChange[] {
  const changes: FoundationHistoryFieldChange[] = []
  pushChange(changes, "name", prev.name, next.name)
  pushChange(changes, "category", prev.category, next.category)
  pushChange(changes, "numberKind", prev.numberKind ?? null, next.numberKind ?? null)

  const valueBefore = prev.value ?? null
  const valueAfter = next.value ?? null
  const valueChanged =
    stableStringify(valueBefore) !== stableStringify(valueAfter)
  pushSemanticDiff(changes, "value", valueBefore, valueAfter)

  // css is derived from value — only log it when value itself didn't change
  // (e.g. css-only tweak) to avoid duplicate noise.
  if (!valueChanged) {
    pushChange(changes, "css", prev.css ?? null, next.css ?? null)
  }

  const modeIds = new Set([
    ...Object.keys(prev.valuesByMode ?? {}),
    ...Object.keys(next.valuesByMode ?? {}),
  ])
  const modeName = (modeId: string, token: FoundationToken) =>
    token.modes?.find((m) => m.modeId === modeId)?.name ?? modeId

  for (const modeId of modeIds) {
    const before = prev.valuesByMode?.[modeId] ?? null
    const after = next.valuesByMode?.[modeId] ?? null
    pushSemanticDiff(
      changes,
      modeName(modeId, next),
      before,
      after,
    )
  }

  return changes
}

export function diffSourceTokens(
  prev: FoundationSource | null | undefined,
  next: FoundationSource,
): FoundationHistorySummary {
  const before = prev?.tokens ?? {}
  const after = next.tokens

  const added: FoundationHistoryItemRef[] = []
  const removed: FoundationHistoryItemRef[] = []
  const changed: FoundationHistoryChangedItem[] = []

  for (const [id, token] of Object.entries(after)) {
    const old = before[id]
    if (!old) {
      added.push(itemRef(token))
      continue
    }
    if (semanticFingerprint(old) !== semanticFingerprint(token)) {
      const fieldChanges = diffTokenFields(old, token)
      if (fieldChanges.length > 0) {
        changed.push({ ...itemRef(token), changes: fieldChanges })
      }
    }
  }

  for (const [id, token] of Object.entries(before)) {
    if (!after[id]) removed.push(itemRef(token))
  }

  added.sort((a, b) => a.name.localeCompare(b.name))
  removed.sort((a, b) => a.name.localeCompare(b.name))
  changed.sort((a, b) => a.name.localeCompare(b.name))

  return {
    kind: "diff",
    added,
    removed,
    changed,
  }
}

function summaryHasChanges(summary: FoundationHistorySummary): boolean {
  if (summary.kind === "initial" || summary.kind === "source_removed") return true
  return (
    summary.added.length > 0 ||
    summary.removed.length > 0 ||
    summary.changed.length > 0
  )
}

function makeHistoryId(): string {
  return `h_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

/**
 * Normalize stored foundations. Non-v2 payloads are discarded (no BC).
 */
export function normalizeFoundationsData(raw: unknown): FoundationsStoredData {
  if (!isPlainObject(raw)) return emptyStoredData()
  if (raw.version !== FOUNDATIONS_DATA_VERSION) return emptyStoredData()
  if (!isPlainObject(raw.sources)) return emptyStoredData()

  const sources: Record<string, FoundationSource> = {}
  for (const [key, value] of Object.entries(raw.sources as Record<string, unknown>)) {
    if (!isPlainObject(value)) continue
    if (!isPlainObject(value.tokens)) continue
    sources[key] = {
      fileKey: typeof value.fileKey === "string" ? value.fileKey : key,
      fileName:
        typeof value.fileName === "string" ? value.fileName : "Unknown file",
      updatedAt:
        typeof value.updatedAt === "string"
          ? value.updatedAt
          : new Date(0).toISOString(),
      tokens: value.tokens as Record<string, FoundationToken>,
    }
  }

  const history = Array.isArray(raw.history)
    ? (raw.history as FoundationHistoryEntry[])
    : []

  return {
    version: FOUNDATIONS_DATA_VERSION,
    sources,
    catalog: flattenCatalog(sources),
    history,
  }
}


export interface MergeResult {
  data: FoundationsStoredData
  historyEntry: FoundationHistoryEntry | null
  /** True when the source was not present before (history kind "initial"). */
  created: boolean
  added: number
  removed: number
  changed: number
  /** True when nothing semantically changed: callers must not write. */
  skipped: boolean
}

/**
 * Replace (or insert) one source slice, rebuild the catalog, and append a
 * history entry only when something changed (or on first import). Mirrors the
 * history logic of syncFoundationsData. Other sources are untouched.
 */
export function mergeFoundationSource(
  existingRaw: unknown,
  source: FoundationSource,
): MergeResult {
  const existing = normalizeFoundationsData(existingRaw)
  const wasV2 =
    isPlainObject(existingRaw) && existingRaw.version === FOUNDATIONS_DATA_VERSION
  const prevSource = wasV2 ? (existing.sources[source.fileKey] ?? null) : null
  const now = source.updatedAt || new Date().toISOString()
  const nextSource: FoundationSource = { ...source, updatedAt: now }

  let historyEntry: FoundationHistoryEntry | null = null
  let added = 0
  let removed = 0
  let changed = 0

  if (!prevSource) {
    const count = Object.keys(nextSource.tokens).length
    added = count
    historyEntry = {
      id: makeHistoryId(),
      at: now,
      fileKey: source.fileKey,
      fileName: source.fileName,
      summary: {
        kind: "initial",
        added: [],
        removed: [],
        changed: [],
        counts: { tokens: count },
      },
    }
  } else {
    const summary = diffSourceTokens(prevSource, nextSource)
    added = summary.added.length
    removed = summary.removed.length
    changed = summary.changed.length
    if (summaryHasChanges(summary)) {
      historyEntry = {
        id: makeHistoryId(),
        at: now,
        fileKey: source.fileKey,
        fileName: source.fileName,
        summary,
      }
    }
  }

  const sources = { ...existing.sources, [source.fileKey]: nextSource }
  const catalog = flattenCatalog(sources)
  const baseHistory = wasV2 ? existing.history : []
  const history = historyEntry
    ? [...baseHistory, historyEntry].slice(-HISTORY_CAP)
    : baseHistory.slice(-HISTORY_CAP)

  return {
    data: { version: FOUNDATIONS_DATA_VERSION, sources, catalog, history },
    historyEntry,
    created: !prevSource,
    added,
    removed,
    changed,
    skipped: historyEntry === null,
  }
}

export async function writeFoundations(
  pb: PocketBase,
  source: FoundationSource,
  opts: { dryRun?: boolean } = {},
): Promise<{
  created: boolean
  added: number
  removed: number
  changed: number
  skipped: boolean
}> {
  const existing = await pb
    .collection("foundations")
    .getList(1, 1, { filter: pb.filter("slug = {:slug}", { slug: FOUNDATIONS_SLUG }) })
    .then((r) => r.items[0] ?? null)

  const merged = mergeFoundationSource(existing?.data, source)
  const result = {
    created: merged.created,
    added: merged.added,
    removed: merged.removed,
    changed: merged.changed,
    skipped: merged.skipped,
  }
  if (merged.skipped || opts.dryRun) return result

  const fields = {
    data: merged.data,
    ...countCatalogTokens(merged.data.catalog),
  }
  if (existing) {
    await pb.collection("foundations").update(existing.id, fields)
  } else {
    await pb.collection("foundations").create({ slug: FOUNDATIONS_SLUG, ...fields })
  }
  return result
}
