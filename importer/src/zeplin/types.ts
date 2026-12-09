// ─── Zeplin REST API types (subset used by the importer) ───────────────────
// Source: https://docs.zeplin.dev/reference (Screen, Screen Version, Layer,
// Text Style Data, Layer Shadow/Blur/Fill, Layer Layout, Design Tokens).
// Fields Zeplin marks optional, or that the docs don't guarantee, are optional
// here. Everything is snake_case as returned by https://api.zeplin.dev/v1.

export interface ZColor {
  r: number // 0–255
  g: number
  b: number
  a: number // 0–1
  source_id?: string
}

export interface ZThumbnails {
  small?: string
  medium?: string
  large?: string
}

export interface ZProject {
  id: string
  name: string
  description?: string
  platform?: string // "web" | "ios" | "android" | "macos"
  thumbnail?: string
  status?: string // "active" | "archived"
  created?: number // unix seconds
  updated?: number
  number_of_screens?: number
  number_of_components?: number
}

export interface ZScreenSection {
  id: string
  name: string
  description?: string
  created?: number
  /** Parent section for nested sections, when present. */
  parent?: { id: string }
}

export interface ZScreen {
  id: string
  name: string
  description?: string
  tags?: string[]
  image?: {
    width: number
    height: number
    original_url?: string
    thumbnails?: ZThumbnails
  }
  created?: number
  updated?: number
  number_of_notes?: number
  number_of_versions?: number
  section?: { id: string }
}

export interface ZRect {
  x: number
  y: number
  width: number
  height: number
  /** Position relative to the screen (Zeplin "absolute"). */
  absolute?: { x: number; y: number }
}

export interface ZGradientStop {
  color: ZColor
  position: number // 0–1
}

export interface ZGradient {
  type: "linear" | "radial" | "angular" | string
  angle?: number
  scale?: number
  color_stops?: ZGradientStop[]
}

export interface ZFill {
  type: "color" | "gradient"
  color?: ZColor
  gradient?: ZGradient
  blend_mode?: string
}

export interface ZBorder {
  thickness: number
  position?: "center" | "inside" | "outside" | string
  fill?: ZFill
}

export interface ZShadow {
  type: "outer" | "inner"
  offset_x: number
  offset_y: number
  blur_radius: number
  spread?: number
  color: ZColor
}

export interface ZBlur {
  type: "gaussian" | "background"
  radius: number
}

export interface ZCornerRadius {
  top_left: number
  top_right: number
  bottom_right: number
  bottom_left: number
}

export interface ZTextStyleData {
  postscript_name?: string
  font_family: string
  font_size: number
  font_weight: number
  font_style?: string // e.g. "italic"
  font_stretch?: number
  line_height?: number
  letter_spacing?: number
  text_align?: "left" | "right" | "center" | "justify" | string
  color?: ZColor
}

export interface ZLayerTextStyle {
  range: { location: number; length: number }
  style: ZTextStyleData
}

export interface ZLayerLayout {
  direction: "row" | "column" | "grid"
  distribution?: "min" | "center" | "max" | "space-between" | string
  gap?: number
  item_alignment?: "min" | "center" | "max" | "stretch" | "baseline" | string
  padding?: { top: number; right: number; bottom: number; left: number }
  wrap?: boolean
  wrap_gap?: number
  column_count?: number
  column_gap?: number
  row_count?: number
  row_gap?: number
}

export interface ZConstraintAxis {
  sizing_mode?: "fixed" | "stretch" | "hug-contents" | string
  min?: number
  max?: number
  relative_to?: string
}

export interface ZLayer {
  id: string
  source_id?: string
  type: "text" | "shape" | "group"
  name?: string
  rect: ZRect
  fills?: ZFill[]
  borders?: ZBorder[]
  shadows?: ZShadow[]
  blur?: ZBlur
  opacity?: number // 0–1
  blend_mode?: string
  border_radius?: number
  corner_radius?: ZCornerRadius
  rotation?: number
  exportable?: boolean
  /** Text layers only. */
  content?: string
  text_styles?: ZLayerTextStyle[]
  /** Group layers only. */
  layers?: ZLayer[]
  /** Group layers referencing a component. */
  component_name?: string
  layout?: ZLayerLayout
  constraints?: { horizontal?: ZConstraintAxis; vertical?: ZConstraintAxis }
  layout_alignment?: string
  layout_grow?: number
}

export interface ZScreenVersionSummary {
  id: string
  created?: number
  commit?: { message?: string }
  creator?: { id: string; username?: string; email?: string }
  image_url?: string
  thumbnails?: ZThumbnails
  width?: number
  height?: number
  density_scale?: number
}

export interface ZScreenVersion extends ZScreenVersionSummary {
  image_url: string
  width: number
  height: number
  density_scale?: number
  background_color?: ZColor
  /** e.g. "figma" | "sketch" | "xd" | "photoshop" */
  source?: string
  source_file_url?: string
  layers?: ZLayer[]
}

export interface ZDesignTokenValue<T> {
  value: T
  metadata?: Record<string, unknown>
}

export interface ZDesignTokens {
  /** name → { value: "rgba(...)" | "rgb(...)" } */
  colors?: Record<string, ZDesignTokenValue<string>>
  /** name → { value: number } */
  spacing?: Record<string, ZDesignTokenValue<number>>
  /** name → { value: text style } */
  text_styles?: Record<
    string,
    ZDesignTokenValue<{
      font?: { family?: string; size?: number; weight?: number; stretch?: number }
      line_height?: number
      letter_spacing?: number
      alignment?: string
      color?: string
    }>
  >
}

/** Everything the importer fetches for one project (client → mapper). */
export interface ZProjectExport {
  project: ZProject
  sections: ZScreenSection[]
  screens: Array<{
    screen: ZScreen
    /** Full versions (with layers), oldest first. */
    versions: ZScreenVersion[]
  }>
}
