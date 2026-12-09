// Ported verbatim from plugin/src/types.ts ("Foundational export" section): the
// stored-data types only (no Figma export types). Keep in sync with the plugin.

/** Design-token category used in the foundations catalog. */
export type FoundationCategory =
  | "color"
  | "typography"
  | "number"
  | "shadow"
  | "blur"
  | "grid"
  | "other"

export type FoundationNumberKind = "spacing" | "radius" | "other"

export type FoundationOrigin =
  | "variable"
  | "paint"
  | "text"
  | "effect"
  | "grid"

/** Normalized value stored on a foundation token (semantic, not raw Figma). */
export type FoundationSemanticValue =
  | { kind: "color"; hex: string; css: string }
  | { kind: "number"; value: number }
  | { kind: "boolean"; value: boolean }
  | { kind: "string"; value: string }
  | { kind: "alias"; aliasId: string; aliasName: string; aliasKey?: string }
  | {
      kind: "shadow"
      x: number
      y: number
      blur: number
      spread: number
      color: string
      opacity: number
      inset: boolean
    }
  | { kind: "blur"; radius: number; type: "LAYER_BLUR" | "BACKGROUND_BLUR" }
  | {
      kind: "shadows"
      shadows: Array<{
        x: number
        y: number
        blur: number
        spread: number
        color: string
        opacity: number
        inset: boolean
      }>
    }
  | {
      kind: "blurs"
      blurs: Array<{ radius: number; type: "LAYER_BLUR" | "BACKGROUND_BLUR" }>
    }
  | {
      kind: "text"
      family: string
      style: string
      size: number
      weight: number
      lineHeight: string
      letterSpacing: string
    }
  | { kind: "paint"; css: string; hex?: string; paints: unknown[] }
  | { kind: "grid"; grids: unknown[] }
  | { kind: "unknown"; raw: unknown }

/** One hop in an alias chain (semantic → … → primitive). */
export interface FoundationAliasStep {
  id: string
  name: string
}

/** Concrete (or unresolved) value after walking aliases for one mode. */
export interface FoundationResolvedModeValue {
  value: FoundationSemanticValue
  aliasChain: FoundationAliasStep[]
  unresolved?: boolean
}

export interface FoundationToken {
  id: string
  name: string
  /** Original Figma variable/style id when catalog key was namespaced. */
  sourceId?: string
  /**
   * Stable Figma variable key (same across library publish / consumer files).
   * Used to resolve aliases that point at library variables from another source.
   */
  key?: string
  sourceFileKey: string
  sourceFileName: string
  category: FoundationCategory
  numberKind?: FoundationNumberKind
  origin: FoundationOrigin
  collectionName?: string
  description?: string
  codeSyntax?: Record<string, string>
  modes?: { modeId: string; name: string }[]
  valuesByMode?: Record<string, FoundationSemanticValue>
  value?: FoundationSemanticValue
  /** Resolved concrete values per mode (cross-source alias walk). */
  resolvedByMode?: Record<string, FoundationResolvedModeValue>
  /** Resolved value for single-value (style) tokens. */
  resolved?: FoundationResolvedModeValue
  css?: string
}

/** Per-Figma-file slice stored inside foundations.data.sources */
export interface FoundationSource {
  fileKey: string
  fileName: string
  updatedAt: string
  tokens: Record<string, FoundationToken>
}

export interface FoundationHistoryItemRef {
  id: string
  name: string
  category: FoundationCategory
}

export interface FoundationHistoryFieldChange {
  path: string
  before: unknown
  after: unknown
}

export interface FoundationHistoryChangedItem extends FoundationHistoryItemRef {
  changes: FoundationHistoryFieldChange[]
}

export interface FoundationHistorySummary {
  kind: "initial" | "diff" | "source_removed"
  added: FoundationHistoryItemRef[]
  removed: FoundationHistoryItemRef[]
  changed: FoundationHistoryChangedItem[]
  counts?: { tokens: number }
}

export interface FoundationHistoryEntry {
  id: string
  at: string
  fileKey: string
  fileName: string
  summary: FoundationHistorySummary
}

/** Shape persisted in foundations.data (v2 catalog + history). */
export interface FoundationsStoredData {
  version: 2
  sources: Record<string, FoundationSource>
  catalog: Record<string, FoundationToken>
  history: FoundationHistoryEntry[]
}

