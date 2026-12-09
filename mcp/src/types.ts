/** Types mirrored from the design-handoff frontend PocketBase models. */

export interface Project {
  id: string
  name: string
  thumbnail_url?: string
  figma_file_url?: string
  frame_count?: number
  updated?: string
  created?: string
}

export interface Frame {
  id: string
  collectionId?: string
  collectionName?: string
  project: string
  /** Optional project section id for grouping screens. */
  section?: string
  name: string
  width?: number
  height?: number
  thumbnail_url?: string
  /** Uploaded screen image (file name). */
  image?: string
  /** Image URL from older publishes. */
  image_url?: string
  figma_url?: string
  page_name?: string
  sort_order?: number
  updated?: string
  created?: string
  expand?: {
    project?: Project
  }
}

export interface Layer {
  id: string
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
  figma_node_id?: string
}

/** A Figma variable or style a layer uses. */
export interface TokenRef {
  id: string
  name: string
  cssVar?: string
}

/** One run of text in a text layer with mixed styles. */
export interface TextSegment {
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

export interface LayerDetail {
  id: string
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
  styles?: {
    backgroundColor?: string
    background?: string
    imageFill?: boolean
    borderRadius?: string
    borderWidth?: string
    borderColor?: string
    borderStyle?: "solid" | "dashed"
    strokeAlign?: "INSIDE" | "OUTSIDE" | "CENTER"
    boxShadow?: string
    textShadow?: string
    filter?: string
    backdropFilter?: string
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
    segments?: TextSegment[]
  } | null
  code?: { css?: string; tailwind?: string; react?: string }
  component?: {
    kind: "COMPONENT" | "INSTANCE" | "COMPONENT_SET"
    name: string
    componentKey?: string
    mainComponentKey?: string
    mainComponentId?: string
    mainComponentName?: string
    componentSetKey?: string
    componentSetId?: string
    componentSetName?: string
    variantProperties?: Record<string, string>
    componentProperties?: Record<string, string>
  }
}

export type CodeFormat = "css" | "tailwind" | "react"
