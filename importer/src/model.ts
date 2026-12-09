// ─── Importer contract: Zeplin → mapped records → PocketBase ───────────────
// The mapper (src/map) turns Zeplin API objects into these shapes. The writer
// (src/pb) turns them into stock PocketBase records (see backend/SCHEMA.md).
// Neither side knows about the other's internals; only these types.

/** JSON stored in layer_details.layout (same shape the Figma plugin writes). */
export interface LayoutJson {
  position: { x: number; y: number }
  dimensions: { width: number; height: number }
  padding?: { top: number; right: number; bottom: number; left: number }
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
  constraints?: { horizontal: string; vertical: string }
}

/** JSON stored in layer_details.styles. */
export interface StylesJson {
  backgroundColor?: string
  borderRadius?: string
  borderWidth?: string
  borderColor?: string
  boxShadow?: string
  opacity?: number
  effects?: Array<{
    type: string // "DROP_SHADOW" | "INNER_SHADOW" | "LAYER_BLUR" | "BACKGROUND_BLUR"
    name: string // "Drop shadow" | "Inner shadow" | "Layer blur" | "Background blur"
    properties: Array<{ label: string; value: string }>
  }>
}

/** JSON stored in layer_details.typography (null for non-text layers). */
export interface TypographyJson {
  fontFamily: string
  fontSize: string // "16px"
  fontWeight: number | string
  lineHeight: string // "24px" or "normal"
  letterSpacing: string // "0px"
  color: string // css color
  textAlign: string
  textDecoration: string // "none"
  textTransform: string // "none"
  characters?: string
}

export interface CodeJson {
  css: string
  tailwind: string
  react: string
}

/** JSON stored in layer_details.component. Zeplin only gives a name. */
export interface ComponentJson {
  kind: "INSTANCE"
  name: string
}

export interface MappedLayerDetail {
  layout: LayoutJson
  styles: StylesJson
  typography: TypographyJson | null
  code: CodeJson
  component?: ComponentJson
}

export interface MappedLayer {
  /** Zeplin layer id; unique within one screen version. */
  zeplinId: string
  name: string
  /** One of the Figma node types allowed by the layers.type select. */
  type: "TEXT" | "RECTANGLE" | "GROUP" | "FRAME" | "INSTANCE"
  /** Frame-relative bounds in design px (same units as MappedFrame.width). */
  x: number
  y: number
  width: number
  height: number
  /** Index among siblings (z-order, 0 = bottom). */
  sortOrder: number
  /** Figma node id when the Zeplin source was Figma, else undefined. */
  figmaNodeId?: string
  detail: MappedLayerDetail
  children: MappedLayer[]
}

export interface MappedFrame {
  /** Screen name: the version-group key in `frames.name`. */
  name: string
  width: number
  height: number
  /** Zeplin image URL to download and upload as `frames.image`. */
  imageUrl: string
  /** Link back to the source design file, when Zeplin knows it. */
  figmaUrl?: string
  /** Deterministic: `zeplin:<screenVersionId>`. Used to skip re-imports. */
  contentHash: string
  /** Zeplin version created time (unix seconds), for ordering. */
  createdAt?: number
  layers: MappedLayer[]
}

export interface MappedScreen {
  zeplinScreenId: string
  name: string
  /** Section name, resolved from the Zeplin section id; undefined = none. */
  sectionName?: string
  sortOrder: number
  /** Oldest first, so the newest version is created last (= Latest). */
  versions: MappedFrame[]
}

export interface MappedProject {
  zeplinProjectId: string
  name: string
  /** Section names in display order. */
  sections: string[]
  screens: MappedScreen[]
}
