import type { CodeFormat, Layer, LayerDetail, TextSegment, TokenRef } from "./types.js"

/**
 * Turns layers and their stored specs into the compact form the tools
 * return. Values that match the CSS or Figma default are left out, tokens
 * are given by name, and layers are nested under their parents, so a model
 * reads far fewer tokens than the raw records hold.
 */

export type CodeOptions = { includeCode: boolean; codeFormats: CodeFormat[] }

export type CompactLayer = {
  id: string
  name: string
  type: string
  x?: number
  y?: number
  width?: number
  height?: number
  layout?: Record<string, unknown>
  styles?: Record<string, unknown>
  typography?: Record<string, unknown>
  component?: Record<string, unknown>
  code?: Partial<Record<CodeFormat, string>>
  children?: CompactLayer[]
}

type Json = Record<string, unknown>

/** Drops undefined values; returns undefined for an empty object. */
function clean(obj: Json): Json | undefined {
  const out: Json = {}
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) out[key] = value
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function unless<T>(value: T | undefined, ...defaults: T[]): T | undefined {
  return value === undefined || defaults.includes(value) ? undefined : value
}

function tokenName(token: TokenRef | undefined): string | undefined {
  return token?.name || undefined
}

function sides(box: { top: number; right: number; bottom: number; left: number } | undefined) {
  if (!box) return undefined
  const { top = 0, right = 0, bottom = 0, left = 0 } = box
  if (!top && !right && !bottom && !left) return undefined
  // CSS shorthand order, shortened the same way CSS allows.
  if (top === bottom && left === right) return top === left ? `${top}` : `${top} ${right}`
  return `${top} ${right} ${bottom} ${left}`
}

function compactLayout(layout: LayerDetail["layout"]): Json | undefined {
  if (!layout) return undefined
  const auto = layout.autoLayout && layout.autoLayout.mode !== "NONE" ? layout.autoLayout : undefined
  const constraints =
    layout.constraints &&
    !(layout.constraints.horizontal === "MIN" && layout.constraints.vertical === "MIN")
      ? layout.constraints
      : undefined
  return clean({
    padding: sides(layout.padding),
    margin: sides(layout.margin),
    autoLayout: auto && clean({ ...auto, wrap: unless(auto.wrap, "nowrap") }),
    constraints,
  })
}

function compactStyles(styles: LayerDetail["styles"]): Json | undefined {
  if (!styles) return undefined
  const hasBorder = !!styles.borderWidth && styles.borderWidth !== "0px"
  const hasCssEffects =
    !!styles.boxShadow || !!styles.textShadow || !!styles.filter || !!styles.backdropFilter
  return clean({
    backgroundColor: styles.backgroundColor,
    background: styles.background,
    backgroundColorToken: tokenName(styles.backgroundColorToken),
    imageFill: styles.imageFill || undefined,
    borderRadius: unless(styles.borderRadius, "0px", "0"),
    borderWidth: hasBorder ? styles.borderWidth : undefined,
    borderColor: hasBorder ? styles.borderColor : undefined,
    borderColorToken: hasBorder ? tokenName(styles.borderColorToken) : undefined,
    borderStyle: hasBorder ? unless(styles.borderStyle, "solid") : undefined,
    strokeAlign: hasBorder ? unless(styles.strokeAlign, "INSIDE") : undefined,
    boxShadow: styles.boxShadow,
    textShadow: styles.textShadow,
    filter: styles.filter,
    backdropFilter: styles.backdropFilter,
    // Layers from older plugins list blurs and other effects only here.
    effects:
      !hasCssEffects && styles.effects?.length
        ? styles.effects.map(
            (e) => `${e.name}: ${e.properties.map((p) => `${p.label} ${p.value}`).join(", ")}`,
          )
        : undefined,
    effectStyle: tokenName(styles.effectStyle),
    transform: styles.transform,
    opacity: unless(styles.opacity, 1),
  })
}

const TEXT_DEFAULTS = {
  textAlign: ["left", "start"],
  textDecoration: ["none"],
  textTransform: ["none"],
  letterSpacing: ["0px", "0em", "0%", "0"],
  lineHeight: ["normal"],
} as const

function compactTypography(typography: LayerDetail["typography"]): Json | undefined {
  if (!typography?.fontFamily) return undefined
  const t = typography
  const main = {
    fontFamily: t.fontFamily,
    fontSize: t.fontSize,
    fontWeight: t.fontWeight,
    lineHeight: unless(t.lineHeight, ...TEXT_DEFAULTS.lineHeight),
    letterSpacing: unless(t.letterSpacing, ...TEXT_DEFAULTS.letterSpacing),
    color: t.color,
    textAlign: unless(t.textAlign, ...TEXT_DEFAULTS.textAlign),
    textDecoration: unless(t.textDecoration, ...TEXT_DEFAULTS.textDecoration),
    textTransform: unless(t.textTransform, ...TEXT_DEFAULTS.textTransform),
  }
  return clean({
    text: t.characters || t.text || t.content || t.value,
    ...main,
    textStyle: tokenName(t.textStyle),
    colorToken: tokenName(t.colorToken),
    // Each run lists only what differs from the main style above.
    runs:
      t.segments && t.segments.length > 1
        ? t.segments.map((segment) => compactSegment(segment, main))
        : undefined,
  })
}

function compactSegment(segment: TextSegment, main: Json): Json {
  const out: Json = { text: segment.characters }
  for (const [key, value] of Object.entries(segment)) {
    if (key === "characters") continue
    const mainValue = main[key]
    const isDefault = (TEXT_DEFAULTS as Record<string, readonly unknown[]>)[key]?.includes(value)
    if (mainValue === undefined ? !isDefault : value !== mainValue) out[key] = value
  }
  return out
}

function compactComponent(component: LayerDetail["component"]): Json | undefined {
  if (!component) return undefined
  const hasProps = (props?: Record<string, string>) =>
    props && Object.keys(props).length > 0 ? props : undefined
  return clean({
    kind: component.kind,
    name: component.name,
    mainComponent: unless(component.mainComponentName, component.name),
    componentSet: component.componentSetName,
    variant: hasProps(component.variantProperties),
    properties: hasProps(component.componentProperties),
  })
}

function compactCode(code: LayerDetail["code"], options: CodeOptions) {
  if (!options.includeCode || !code) return undefined
  const out: Partial<Record<CodeFormat, string>> = {}
  for (const format of options.codeFormats) {
    if (code[format]) out[format] = code[format]
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** One layer with its specs, without children. */
export function compactLayer(
  layer: Layer,
  detail: LayerDetail | undefined,
  options: CodeOptions,
): CompactLayer {
  return clean({
    id: layer.id,
    name: layer.name,
    type: layer.type,
    x: layer.x,
    y: layer.y,
    width: layer.width,
    height: layer.height,
    layout: compactLayout(detail?.layout),
    styles: compactStyles(detail?.styles),
    typography: compactTypography(detail?.typography),
    component: compactComponent(detail?.component),
    code: compactCode(detail?.code, options),
  }) as CompactLayer
}

/** Nests layers under their parents, keeping each level in layer order. */
export function layerTree(
  layers: Layer[],
  detailsByLayer: Map<string, LayerDetail>,
  options: CodeOptions,
): CompactLayer[] {
  const sorted = [...layers].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
  const nodes = new Map<string, CompactLayer>()
  for (const layer of sorted) {
    nodes.set(layer.id, compactLayer(layer, detailsByLayer.get(layer.id), options))
  }
  const roots: CompactLayer[] = []
  for (const layer of sorted) {
    const node = nodes.get(layer.id)!
    const parent = layer.parent ? nodes.get(layer.parent) : undefined
    if (parent) (parent.children ??= []).push(node)
    else roots.push(node)
  }
  return roots
}
