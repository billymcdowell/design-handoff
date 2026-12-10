import type { RecordModel } from "pocketbase"

/** Figma node type, e.g. "FRAME" or "TEXT". Kept open: Figma adds types
 *  (SLOT was one) and the server stores any value. */
export type LayerType = string

export type UserRole = "designer" | "developer"

export interface User extends RecordModel {
  email: string
  name?: string
  avatar?: string
  verified?: boolean
  /** `designer` can mutate; `developer` is read-only (view + copy). */
  role?: UserRole
}

export interface Project extends RecordModel {
  owner: string
  name: string
  thumbnail?: string
  thumbnail_url?: string
  figma_file_url?: string
  frame_count: number
  expand?: {
    owner?: User
  }
}

/** Optional screen group within a project. */
export interface Section extends RecordModel {
  project: string
  name: string
  sort_order?: number
  expand?: {
    project?: Project
  }
}

export interface Frame extends RecordModel {
  project: string
  /** Optional section id — groups screens in the project view. */
  section?: string
  name: string
  width?: number
  height?: number
  thumbnail?: string
  thumbnail_url?: string
  image?: string
  image_url?: string
  figma_url?: string
  /** Figma page name the screen was published from. */
  page_name?: string
  sort_order?: number
  expand?: {
    project?: Project
    section?: Section
  }
}

/** A Figma variable or style a layer uses. */
export type TokenRef = {
  id: string
  name: string
  /** CSS variable the foundations export defines, e.g. "--brand-primary".
   *  Missing on layers published by older plugins. */
  cssVar?: string
}

/** Layer styles as the plugin publishes them. Older plugins sent fewer
 *  fields, so everything is optional. */
export type LayerStyles = {
  /** A single solid colour. Absent when the layer has no fill. */
  backgroundColor?: string
  /** CSS `background` for gradients or stacked fills. */
  background?: string
  /** The layer has an image or video fill. */
  imageFill?: boolean
  borderRadius?: string
  borderWidth?: string
  borderColor?: string
  borderStyle?: "solid" | "dashed"
  /** Where Figma draws the stroke. Outside and centre strokes are `outline` in code. */
  strokeAlign?: "INSIDE" | "OUTSIDE" | "CENTER"
  boxShadow?: string
  textShadow?: string
  filter?: string
  backdropFilter?: string
  /** e.g. "rotate(-15deg)" for a rotated layer. */
  transform?: string
  opacity?: number
  effects?: Array<{
    type: string
    name: string
    properties: Array<{ label: string; value: string }>
  }>
  backgroundColorToken?: TokenRef
  borderColorToken?: TokenRef
  effectStyle?: TokenRef
}

/** One run of text in a text layer with mixed styles. */
export type TextSegment = {
  characters: string
  fontFamily: string
  fontSize: string
  fontWeight: number
  lineHeight: string
  letterSpacing: string
  color: string
  textDecoration: string
  textTransform: string
}

export interface Layer extends RecordModel {
  frame: string
  parent?: string
  name: string
  type: LayerType
  x?: number
  y?: number
  width?: number
  height?: number
  clickable?: boolean
  sort_order?: number
  /** Raw Figma node id for deep links. */
  figma_node_id?: string
}

export interface LayerDetail extends RecordModel {
  layer: string
  layout?: {
    position?: { x: number; y: number }
    dimensions?: { width: number; height: number }
    padding?: { top: number; right: number; bottom: number; left: number }
    margin?: { top: number; right: number; bottom: number; left: number }
    autoLayout?: {
      mode: "NONE" | "HORIZONTAL" | "VERTICAL" | "GRID"
      direction?: "row" | "column"
      gap?: string
      justifyContent?: string
      alignItems?: string
      wrap?: "wrap" | "nowrap"
      sizingHorizontal?: "FIXED" | "HUG" | "FILL"
      sizingVertical?: "FIXED" | "HUG" | "FILL"
    }
    constraints?: {
      horizontal: string
      vertical: string
    }
  }
  styles?: LayerStyles
  typography?: {
    fontFamily?: string
    fontSize?: string
    fontWeight?: string | number
    lineHeight?: string
    letterSpacing?: string
    color?: string
    textAlign?: string
    textDecoration?: string
    textTransform?: string
    characters?: string
    text?: string
    content?: string
    value?: string
    textStyle?: TokenRef
    colorToken?: TokenRef
    /** Each differently styled run, when the text mixes styles. The fields
     *  above then describe the longest run. */
    segments?: TextSegment[]
  } | null
  code?: { css?: string; tailwind?: string; react?: string }
  component?: {
    kind: "COMPONENT" | "INSTANCE" | "COMPONENT_SET"
    name: string
    /** Figma `node.key` on this COMPONENT (stable for library components). */
    componentKey?: string
    /** For instances: key of the resolved main component. */
    mainComponentKey?: string
    /** For instances: node id of the resolved main component. */
    mainComponentId?: string
    mainComponentName?: string
    /** Figma `node.key` of the parent COMPONENT_SET when applicable. */
    componentSetKey?: string
    /** Node id of the parent COMPONENT_SET when applicable. */
    componentSetId?: string
    componentSetName?: string
    variantProperties?: Record<string, string>
    componentProperties?: Record<string, string>
  }
}

export interface Foundation extends RecordModel {
  slug: string
  data: FoundationsData
  variables_count: number
  styles_count: number
  /** Sent back as `expected_updated` so a stale write is refused. */
  updated: string
}

/** Token / style ref bound on a synced library component. */
export interface LibraryTokenRef {
  id: string
  name: string
}

/** Slim variant summary stored on `library_components.variants`. */
export interface LibraryComponentVariantSummary {
  key: string
  name: string
  properties: Record<string, string>
  figma_node_id: string
}

/** @deprecated Prefer LibraryComponentVariantSummary or LibraryComponentVariantRecord */
export type LibraryComponentVariant = LibraryComponentVariantSummary

/** Flattened overlay row stored on a component variant (not a PB `layers` row). */
export interface ComponentVariantLayer {
  id: string
  parent?: string
  name: string
  type: string
  x?: number
  y?: number
  width?: number
  height?: number
  clickable?: boolean
  sort_order?: number
  figma_node_id?: string
}

/** Specs keyed by Figma node id on a component variant. */
export interface ComponentVariantLayerDetail {
  layout?: LayerDetail["layout"]
  styles?: LayerDetail["styles"]
  typography?: LayerDetail["typography"]
  code?: LayerDetail["code"]
  component?: LayerDetail["component"]
}

export interface LibraryComponentVariantRecord extends RecordModel {
  library_component: string
  key: string
  name: string
  properties?: Record<string, string>
  figma_node_id?: string
  is_default?: boolean
  preview?: string
  width?: number
  height?: number
  layers?: ComponentVariantLayer[]
  layer_details?: Record<string, ComponentVariantLayerDetail>
  content_hash?: string
}

export interface LibraryComponent extends RecordModel {
  key: string
  name: string
  kind: "COMPONENT" | "COMPONENT_SET"
  file_key: string
  file_name: string
  figma_node_id?: string
  page_name?: string
  hidden?: boolean
  preview?: string
  variants?: LibraryComponentVariantSummary[]
  tokens_used?: LibraryTokenRef[]
  description?: string
  content_hash?: string
}

export interface ComponentLibrarySource {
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

export interface ComponentLibrariesData {
  version: 1
  sources: Record<string, ComponentLibrarySource>
  history: ComponentLibraryHistoryEntry[]
}

export interface ComponentLibrary extends RecordModel {
  slug: string
  data: ComponentLibrariesData
  components_count: number
  /** Sent back as `expected_updated` so a stale write is refused. */
  updated: string
}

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

export type FoundationAliasStep = {
  id: string
  name: string
}

export type FoundationResolvedModeValue = {
  value: FoundationSemanticValue
  aliasChain: FoundationAliasStep[]
  unresolved?: boolean
}

export type FoundationToken = {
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

export type FoundationSource = {
  fileKey: string
  fileName: string
  updatedAt: string
  tokens: Record<string, FoundationToken>
}

export type FoundationHistoryItemRef = {
  id: string
  name: string
  category: FoundationCategory
}

export type FoundationHistoryFieldChange = {
  path: string
  before: unknown
  after: unknown
}

export type FoundationHistoryChangedItem = FoundationHistoryItemRef & {
  changes: FoundationHistoryFieldChange[]
}

export type FoundationHistorySummary = {
  kind: "initial" | "diff" | "source_removed"
  added: FoundationHistoryItemRef[]
  removed: FoundationHistoryItemRef[]
  changed: FoundationHistoryChangedItem[]
  counts?: { tokens: number }
}

export type FoundationHistoryEntry = {
  id: string
  at: string
  fileKey: string
  fileName: string
  summary: FoundationHistorySummary
}

export type FoundationsData = {
  version?: number
  sources?: Record<string, FoundationSource>
  catalog?: Record<string, FoundationToken>
  history?: FoundationHistoryEntry[]
}

export const FEEDBACK_TYPES = ["bug", "idea", "ux"] as const
export type FeedbackType = (typeof FEEDBACK_TYPES)[number]

/** Product feedback about Design Handoff (Admin reviews in PocketBase). */
export interface Feedback extends RecordModel {
  author: string
  type: FeedbackType
  message: string
  page?: string
  expand?: {
    author?: User
  }
}

/** One event type a webhook can subscribe to (served by GET /api/webhooks/catalog). */
export interface WebhookEventInfo {
  type: string
  group: string
  description: string
  /** Feedback and account events: only webhooks an admin creates without an owner get these. */
  adminOnly: boolean
}

export interface WebhookCatalog {
  events: WebhookEventInfo[]
  /** PocketBase Application URL, used for links in payloads. */
  appUrl: string
  maxAttempts: number
  keepDays: number
}

/** An endpoint that receives a signed POST for each subscribed event. */
export interface Webhook extends RecordModel {
  /** Empty when a PocketBase Admin created it; those receive every event. */
  owner: string
  name: string
  url: string
  all_events: boolean
  events: string[] | null
  paused: boolean
  /** Standard Webhooks signing secret (`whsec_…`), generated by the server. */
  secret: string
}

export type WebhookDeliveryStatus = "pending" | "succeeded" | "failed"

/** One event sent to one webhook, with the result of its latest attempt. */
export interface WebhookDelivery extends RecordModel {
  webhook: string
  event: string
  /** The exact JSON body sent. */
  payload: { type: string; timestamp: string; data: Record<string, unknown> }
  status: WebhookDeliveryStatus
  attempts: number
  next_attempt_at: string
  last_attempt_at: string
  /** 0 when no response came back. */
  response_status: number
  response_body: string
  error: string
  duration_ms: number
}
