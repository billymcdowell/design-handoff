/// <reference types="@figma/plugin-typings" />

// ─── Paint, stroke, effect and text values → CSS ──────────────────────────
// Pure functions over plain Figma-shaped objects (no `figma` global), so the
// spec values developers copy can be unit-tested.

/** Round to at most `digits` decimals, without trailing zeros. */
export function round(n: number, digits = 2): number {
  const f = 10 ** digits
  return Math.round(n * f) / f
}

/** "12px", "0.5px"; whole numbers stay whole. */
export function px(n: number): string {
  return `${round(n)}px`
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) =>
    Math.round(Math.min(1, Math.max(0, n)) * 255)
      .toString(16)
      .padStart(2, "0")
  // Lowercase, as earlier versions stored it, so token values don't all
  // show as changed in the Foundations history.
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

/** A colour with its own alpha and the paint's opacity: hex when opaque, rgba() otherwise. */
export function colorCss(color: RGB | RGBA, opacity = 1): string {
  const alpha = round(("a" in color && typeof color.a === "number" ? color.a : 1) * opacity, 3)
  if (alpha >= 1) return rgbToHex(color.r, color.g, color.b)
  const c = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 255)
  return `rgba(${c(color.r)}, ${c(color.g)}, ${c(color.b)}, ${alpha})`
}

/** Paints Figma draws: visible and not fully transparent. Bottom first, as Figma stores them. */
export function visiblePaints(paints: unknown): Paint[] {
  if (!Array.isArray(paints)) return []
  return (paints as Paint[]).filter(
    (p) => p && p.visible !== false && (p.opacity ?? 1) > 0,
  )
}

function isGradient(paint: Paint): paint is GradientPaint {
  return paint.type.startsWith("GRADIENT_")
}

/** Point in the layer's 0–1 box for a point in gradient space (inverse of gradientTransform). */
function gradientPoint(t: Transform, u: number, v: number): [number, number] {
  const [[a, b, c], [d, e, f]] = t
  const det = a * e - b * d
  if (Math.abs(det) < 1e-9) return [u, v]
  return [(e * (u - c) - b * (v - f)) / det, (-d * (u - c) + a * (v - f)) / det]
}

function stopsCss(paint: GradientPaint): string {
  return paint.gradientStops
    .map((s) => `${colorCss(s.color, paint.opacity ?? 1)} ${round(s.position * 100)}%`)
    .join(", ")
}

/** CSS for a Figma gradient. Width and height turn the handles into an angle. */
export function gradientCss(paint: GradientPaint, width = 1, height = 1): string {
  const t = paint.gradientTransform ?? [
    [1, 0, 0],
    [0, 1, 0],
  ]
  const stops = stopsCss(paint)
  if (paint.type === "GRADIENT_LINEAR") {
    const [sx, sy] = gradientPoint(t, 0, 0.5)
    const [ex, ey] = gradientPoint(t, 1, 0.5)
    const dx = (ex - sx) * width
    const dy = (ey - sy) * height
    // CSS angles start at "to top" and turn clockwise; y grows downwards.
    const angle = round(((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360, 1)
    return `linear-gradient(${angle}deg, ${stops})`
  }
  const [cx, cy] = gradientPoint(t, 0.5, 0.5)
  const at = `at ${round(cx * 100, 1)}% ${round(cy * 100, 1)}%`
  if (paint.type === "GRADIENT_ANGULAR") {
    const [hx, hy] = gradientPoint(t, 1, 0.5)
    const angle = round(
      ((Math.atan2((hx - cx) * width, -(hy - cy) * height) * 180) / Math.PI + 360) % 360,
      1,
    )
    return `conic-gradient(from ${angle}deg ${at}, ${stops})`
  }
  // Radial; diamond has no CSS equivalent and is drawn as radial.
  return `radial-gradient(ellipse ${at}, ${stops})`
}

export interface FillCss {
  /** Set when the layer shows a single solid colour. */
  backgroundColor?: string
  /** CSS `background` when there are gradients or several visible fills. */
  background?: string
  /** An image or video fill, which CSS can't reproduce from the spec. */
  imageFill?: boolean
}

/**
 * The layer's fills as CSS. Figma lists fills bottom first; CSS lists
 * background layers top first and allows a plain colour only as the last
 * one. An opaque solid fill hides everything below it.
 */
export function fillsCss(paints: unknown, width = 1, height = 1): FillCss {
  const topFirst = visiblePaints(paints).reverse()
  const layers: { css: string; solid: boolean }[] = []
  let imageFill = false
  for (const paint of topFirst) {
    if (paint.type === "SOLID") {
      const css = colorCss(paint.color, paint.opacity ?? 1)
      layers.push({ css, solid: true })
      const opaque = (paint.opacity ?? 1) >= 1 && (!paint.blendMode || paint.blendMode === "NORMAL")
      if (opaque) break
    } else if (isGradient(paint)) {
      layers.push({ css: gradientCss(paint, width, height), solid: false })
    } else {
      imageFill = true
    }
  }
  const result: FillCss = imageFill ? { imageFill } : {}
  if (layers.length === 0) return result
  if (layers.length === 1 && layers[0].solid) return { ...result, backgroundColor: layers[0].css }
  const css = layers.map((layer, i) =>
    layer.solid && i < layers.length - 1 ? `linear-gradient(${layer.css}, ${layer.css})` : layer.css,
  )
  return { ...result, background: css.join(", ") }
}

/** Colour of the topmost visible paint: a solid colour, or a gradient's first stop. */
function topPaint(paints: unknown): Paint | undefined {
  const visible = visiblePaints(paints)
  return visible[visible.length - 1]
}

export function topPaintColor(paints: unknown): string | undefined {
  const top = topPaint(paints)
  if (!top) return undefined
  if (top.type === "SOLID") return colorCss(top.color, top.opacity ?? 1)
  if (isGradient(top) && top.gradientStops.length > 0) {
    return colorCss(top.gradientStops[0].color, top.opacity ?? 1)
  }
  return undefined
}

/** The topmost visible solid paint (where a bound colour variable lives). */
export function topSolidPaint(paints: unknown): SolidPaint | undefined {
  const top = topPaint(paints)
  return top?.type === "SOLID" ? top : undefined
}

export interface StrokeCss {
  /** "1px", or "1px 0px 1px 0px" when the sides differ (top right bottom left). */
  width: string
  color: string
  style: "solid" | "dashed"
  /** Where Figma draws the stroke; outside and centre strokes don't take up space. */
  align: "INSIDE" | "OUTSIDE" | "CENTER"
}

interface StrokeSource {
  strokes?: unknown
  strokeWeight?: number | symbol
  strokeAlign?: "INSIDE" | "OUTSIDE" | "CENTER"
  strokeTopWeight?: number
  strokeRightWeight?: number
  strokeBottomWeight?: number
  strokeLeftWeight?: number
  dashPattern?: readonly number[]
}

export function strokeCss(node: StrokeSource): StrokeCss | null {
  const color = topPaintColor(node.strokes)
  if (!color) return null
  const uniform = typeof node.strokeWeight === "number" ? node.strokeWeight : undefined
  const sides = [
    node.strokeTopWeight,
    node.strokeRightWeight,
    node.strokeBottomWeight,
    node.strokeLeftWeight,
  ].map((w) => (typeof w === "number" ? w : (uniform ?? 0)))
  const allSame = sides.every((w) => w === sides[0])
  if (sides.every((w) => w <= 0) && !(uniform && uniform > 0)) return null
  const width = allSame ? px(uniform ?? sides[0]) : sides.map(px).join(" ")
  return {
    width,
    color,
    style: node.dashPattern && node.dashPattern.length > 0 ? "dashed" : "solid",
    align: node.strokeAlign ?? "INSIDE",
  }
}

interface RadiusSource {
  cornerRadius?: number | symbol
  topLeftRadius?: number
  topRightRadius?: number
  bottomRightRadius?: number
  bottomLeftRadius?: number
}

/** "8px", or "8px 8px 0px 0px" for different corners (top-left, top-right, bottom-right, bottom-left). */
export function radiusCss(node: RadiusSource): string | undefined {
  if (typeof node.cornerRadius === "number") {
    return node.cornerRadius > 0 ? px(node.cornerRadius) : undefined
  }
  const corners = [
    node.topLeftRadius,
    node.topRightRadius,
    node.bottomRightRadius,
    node.bottomLeftRadius,
  ].map((r) => (typeof r === "number" ? r : 0))
  if (corners.every((r) => r <= 0)) return undefined
  if (corners.every((r) => r === corners[0])) return px(corners[0])
  return corners.map(px).join(" ")
}

function isShadow(effect: Effect): effect is DropShadowEffect | InnerShadowEffect {
  return (
    (effect.type === "DROP_SHADOW" || effect.type === "INNER_SHADOW") && effect.visible !== false
  )
}

/** Every visible shadow as `box-shadow`, with spread and inset. */
export function boxShadowCss(effects: unknown): string | undefined {
  if (!Array.isArray(effects)) return undefined
  const shadows = (effects as Effect[]).filter(isShadow).map((e) => {
    const inset = e.type === "INNER_SHADOW" ? "inset " : ""
    return `${inset}${px(e.offset.x)} ${px(e.offset.y)} ${px(e.radius)} ${px(e.spread ?? 0)} ${colorCss(e.color)}`
  })
  return shadows.length > 0 ? shadows.join(", ") : undefined
}

/** Drop shadows on text as `text-shadow` (which has no spread or inset). */
export function textShadowCss(effects: unknown): string | undefined {
  if (!Array.isArray(effects)) return undefined
  const shadows = (effects as Effect[])
    .filter((e): e is DropShadowEffect => e.type === "DROP_SHADOW" && e.visible !== false)
    .map((e) => `${px(e.offset.x)} ${px(e.offset.y)} ${px(e.radius)} ${colorCss(e.color)}`)
  return shadows.length > 0 ? shadows.join(", ") : undefined
}

/** Layer blur → `filter`, background blur → `backdrop-filter`. */
export function blurCss(effects: unknown): { filter?: string; backdropFilter?: string } {
  if (!Array.isArray(effects)) return {}
  const out: { filter?: string; backdropFilter?: string } = {}
  for (const e of effects as Effect[]) {
    if (e.visible === false) continue
    // Figma's blur radius is about twice CSS's standard deviation.
    if (e.type === "LAYER_BLUR" && !out.filter) out.filter = `blur(${px(e.radius / 2)})`
    if (e.type === "BACKGROUND_BLUR" && !out.backdropFilter) {
      out.backdropFilter = `blur(${px(e.radius / 2)})`
    }
  }
  return out
}

/** Figma rotates counter-clockwise; CSS clockwise. */
export function rotationCss(rotation: number | undefined): string | undefined {
  if (typeof rotation !== "number") return undefined
  const deg = round(-rotation, 2)
  if (Math.abs(deg) < 0.01) return undefined
  return `rotate(${deg}deg)`
}

/** Figma line height → CSS. "Auto" is the font's own spacing, which CSS calls `normal`. */
export function lineHeightCss(lineHeight: unknown, fontSize: number): string {
  if (lineHeight && typeof lineHeight === "object" && "unit" in lineHeight) {
    const lh = lineHeight as LineHeight
    if (lh.unit === "PIXELS") return px(lh.value)
    if (lh.unit === "PERCENT") return px((fontSize * lh.value) / 100)
  }
  return "normal"
}

/** Figma letter spacing → CSS. Percent becomes em, so it scales with the font size. */
export function letterSpacingCss(letterSpacing: unknown): string {
  if (letterSpacing && typeof letterSpacing === "object" && "unit" in letterSpacing) {
    const ls = letterSpacing as LetterSpacing
    if (ls.value === 0) return "0px"
    if (ls.unit === "PERCENT") return `${round(ls.value / 100, 4)}em`
    return px(ls.value)
  }
  return "0px"
}

export function textDecorationCss(decoration: unknown): string {
  if (decoration === "UNDERLINE") return "underline"
  if (decoration === "STRIKETHROUGH") return "line-through"
  return "none"
}

export function textTransformCss(textCase: unknown): string {
  if (textCase === "UPPER") return "uppercase"
  if (textCase === "LOWER") return "lowercase"
  if (textCase === "TITLE") return "capitalize"
  return "none"
}

/** A valid CSS class from a layer name: "Button / Primary" → "button-primary". */
export function cssClassName(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  if (!slug) return "layer"
  return /^[0-9]/.test(slug) ? `layer-${slug}` : slug
}

/** The variable name the web app's CSS export defines for a token (keep in sync with
 *  frontend/src/features/foundations/export toCssVarName). */
export function cssVarName(variable: { name: string; codeSyntax?: { WEB?: string } }): string {
  const web = variable.codeSyntax?.WEB?.trim()
  if (web) {
    const match = web.match(/--([a-zA-Z0-9_-]+)/)
    if (match) return `--${match[1]}`
    if (web.startsWith("--")) return web
  }
  const slug = variable.name
    .split(/[/\s]+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .join("-")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
  return `--${slug || "token"}`
}
