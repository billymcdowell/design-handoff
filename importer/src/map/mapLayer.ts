import type {
  LayoutJson,
  MappedLayer,
  StylesJson,
  TypographyJson,
} from "../model.js"
import type { ZFill, ZLayer, ZLayerLayout, ZShadow } from "../zeplin/types.js"
import { generateCode } from "./codegen.js"
import { colorToCss, gradientToCss } from "./color.js"

const MAX_TEXT_CHARACTERS = 5000

export interface MapContext {
  /** version.source === "figma": expose source_id as figmaNodeId. */
  figma: boolean
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n)
const round = (n: unknown): number => (finite(n) ? Math.round(n) : 0)
const fmt = (n: number) => `${Math.round(n * 100) / 100}px`

const EFFECT_NAMES = {
  DROP_SHADOW: "Drop shadow",
  INNER_SHADOW: "Inner shadow",
  LAYER_BLUR: "Layer blur",
  BACKGROUND_BLUR: "Background blur",
} as const

function fillToCss(fill: ZFill | undefined): string | undefined {
  if (!fill) return undefined
  if (fill.type === "gradient") return gradientToCss(fill.gradient)
  return colorToCss(fill.color)
}

/** First fill that yields a usable colour or gradient. */
function firstFillCss(fills: ZFill[] | undefined): string | undefined {
  if (!Array.isArray(fills)) return undefined
  for (const f of fills) {
    const css = fillToCss(f)
    if (css) return css
  }
  return undefined
}

function shadowToCss(s: ZShadow): string {
  const color = colorToCss(s.color) ?? "rgba(0, 0, 0, 0.25)"
  const parts = [fmt(s.offset_x ?? 0), fmt(s.offset_y ?? 0), fmt(s.blur_radius ?? 0)]
  if (finite(s.spread) && s.spread !== 0) parts.push(fmt(s.spread))
  return `${s.type === "inner" ? "inset " : ""}${parts.join(" ")} ${color}`
}

function mapStyles(layer: ZLayer, isText: boolean): StylesJson {
  const styles: StylesJson = {}
  if (!isText) {
    const bg = firstFillCss(layer.fills)
    if (bg) styles.backgroundColor = bg
  }

  const cr = layer.corner_radius
  if (cr) {
    const v = [cr.top_left, cr.top_right, cr.bottom_right, cr.bottom_left].map((n) =>
      finite(n) ? n : 0,
    )
    if (v.some((n) => n > 0)) {
      styles.borderRadius = v.every((n) => n === v[0]) ? fmt(v[0]) : v.map(fmt).join(" ")
    }
  } else if (finite(layer.border_radius) && layer.border_radius > 0) {
    styles.borderRadius = fmt(layer.border_radius)
  }

  const border = Array.isArray(layer.borders) ? layer.borders[0] : undefined
  if (border && finite(border.thickness) && border.thickness > 0) {
    styles.borderWidth = fmt(border.thickness)
    const bc = fillToCss(border.fill)
    if (bc) styles.borderColor = bc
  }

  const effects: NonNullable<StylesJson["effects"]> = []
  const shadows = Array.isArray(layer.shadows) ? layer.shadows : []
  if (shadows.length > 0) styles.boxShadow = shadows.map(shadowToCss).join(", ")
  for (const s of shadows) {
    const type = s.type === "inner" ? "INNER_SHADOW" : "DROP_SHADOW"
    effects.push({
      type,
      name: EFFECT_NAMES[type],
      properties: [
        { label: "X", value: fmt(s.offset_x ?? 0) },
        { label: "Y", value: fmt(s.offset_y ?? 0) },
        { label: "Blur", value: fmt(s.blur_radius ?? 0) },
        { label: "Spread", value: fmt(s.spread ?? 0) },
        { label: "Color", value: colorToCss(s.color) ?? "rgba(0, 0, 0, 0.25)" },
      ],
    })
  }
  if (layer.blur && finite(layer.blur.radius)) {
    const type = layer.blur.type === "background" ? "BACKGROUND_BLUR" : "LAYER_BLUR"
    effects.push({
      type,
      name: EFFECT_NAMES[type],
      properties: [{ label: "Blur", value: fmt(layer.blur.radius) }],
    })
  }
  if (effects.length > 0) styles.effects = effects

  styles.opacity = finite(layer.opacity) ? layer.opacity : 1
  return styles
}

function mapTypography(layer: ZLayer): TypographyJson {
  const first = Array.isArray(layer.text_styles) ? layer.text_styles[0]?.style : undefined
  const content = typeof layer.content === "string" ? layer.content : ""
  const color =
    colorToCss(first?.color) ?? firstFillCss(layer.fills) ?? "#000000"
  return {
    fontFamily: first?.font_family ?? "sans-serif",
    fontSize: fmt(first?.font_size ?? 16),
    fontWeight: first?.font_weight ?? 400,
    lineHeight: finite(first?.line_height) ? fmt(first.line_height) : "normal",
    letterSpacing: fmt(finite(first?.letter_spacing) ? first.letter_spacing : 0),
    color,
    textAlign: first?.text_align ?? "left",
    textDecoration: "none",
    textTransform: "none",
    characters: content.slice(0, MAX_TEXT_CHARACTERS),
  }
}

const ALIGN: Record<string, string> = {
  min: "flex-start",
  center: "center",
  max: "flex-end",
  "space-between": "space-between",
  stretch: "stretch",
  baseline: "baseline",
}

const SIZING: Record<string, "FIXED" | "HUG" | "FILL"> = {
  fixed: "FIXED",
  "hug-contents": "HUG",
  stretch: "FILL",
}

function mapAutoLayout(zl: ZLayerLayout | undefined): NonNullable<LayoutJson["autoLayout"]> | undefined {
  if (!zl) return undefined
  const mode =
    zl.direction === "row" ? "HORIZONTAL" : zl.direction === "column" ? "VERTICAL" : zl.direction === "grid" ? "GRID" : undefined
  if (!mode) return undefined
  const al: NonNullable<LayoutJson["autoLayout"]> = { mode }
  if (mode !== "GRID") al.direction = zl.direction as "row" | "column"
  const gap = finite(zl.gap) ? zl.gap : mode === "GRID" ? zl.column_gap : undefined
  if (finite(gap)) al.gap = fmt(gap)
  if (zl.distribution && ALIGN[zl.distribution]) al.justifyContent = ALIGN[zl.distribution]
  if (zl.item_alignment && ALIGN[zl.item_alignment]) al.alignItems = ALIGN[zl.item_alignment]
  if (mode !== "GRID") al.wrap = zl.wrap ? "wrap" : "nowrap"
  return al
}

function mapLayout(layer: ZLayer, x: number, y: number, width: number, height: number): LayoutJson {
  const layout: LayoutJson = { position: { x, y }, dimensions: { width, height } }
  const zl = layer.layout
  const p = zl?.padding
  if (p) {
    layout.padding = { top: round(p.top), right: round(p.right), bottom: round(p.bottom), left: round(p.left) }
  }
  let al = mapAutoLayout(zl)
  const h = SIZING[layer.constraints?.horizontal?.sizing_mode ?? ""]
  const v = SIZING[layer.constraints?.vertical?.sizing_mode ?? ""]
  if (h || v) {
    al ??= { mode: "NONE" }
    if (h) al.sizingHorizontal = h
    if (v) al.sizingVertical = v
  }
  if (al) layout.autoLayout = al
  return layout
}

export function mapLayer(
  layer: ZLayer,
  index: number,
  parentAbs: { x: number; y: number },
  ctx: MapContext,
): MappedLayer {
  const rect = layer.rect ?? { x: 0, y: 0, width: 0, height: 0 }
  const abs = rect.absolute
  const x = round(abs && finite(abs.x) ? abs.x : parentAbs.x + (finite(rect.x) ? rect.x : 0))
  const y = round(abs && finite(abs.y) ? abs.y : parentAbs.y + (finite(rect.y) ? rect.y : 0))
  const width = round(rect.width)
  const height = round(rect.height)

  const hasComponent = typeof layer.component_name === "string" && layer.component_name !== ""
  const type: MappedLayer["type"] =
    layer.type === "text"
      ? "TEXT"
      : layer.type === "shape"
        ? "RECTANGLE"
        : hasComponent
          ? "INSTANCE"
          : layer.layout
            ? "FRAME"
            : "GROUP"
  const isText = type === "TEXT"
  const name =
    typeof layer.name === "string" && layer.name.trim() !== ""
      ? layer.name
      : isText
        ? "Text"
        : layer.type === "shape"
          ? "Rectangle"
          : "Group"

  const detailNoCode = {
    layout: mapLayout(layer, x, y, width, height),
    styles: mapStyles(layer, isText),
    typography: isText ? mapTypography(layer) : null,
    ...(hasComponent ? { component: { kind: "INSTANCE" as const, name: layer.component_name as string } } : {}),
  }

  const children = (Array.isArray(layer.layers) ? layer.layers : []).map((c, i) =>
    mapLayer(c, i, { x, y }, ctx),
  )

  const mapped: MappedLayer = {
    zeplinId: layer.id,
    name,
    type,
    x,
    y,
    width,
    height,
    sortOrder: index,
    detail: { ...detailNoCode, code: generateCode({ name, type, detail: detailNoCode }) },
    children,
  }
  if (ctx.figma && layer.source_id) mapped.figmaNodeId = layer.source_id
  return mapped
}
