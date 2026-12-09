import type { CodeJson, MappedLayer, MappedLayerDetail } from "../model.js"

// Generates CSS / Tailwind / React strings the same way the Figma plugin's
// cssEngine does, from the already-mapped detail. Deterministic, pure.
// Layers are positioned absolutely (frame-relative), as freeform Figma nodes are.

type Detail = Omit<MappedLayerDetail, "code">

const px = (n: number) => `${Math.round(n * 100) / 100}px`

interface Css {
  position?: string
  display?: string
  flexDirection?: string
  flexWrap?: string
  justifyContent?: string
  alignItems?: string
  gap?: string
  width: string
  height: string
}

function buildCss(detail: Detail): Css {
  const { layout } = detail
  const w = layout.dimensions.width
  const h = layout.dimensions.height
  const al = layout.autoLayout
  const css: Css = { position: "absolute", width: px(w), height: px(h) }
  if (al && al.mode !== "NONE") {
    if (al.mode === "GRID") {
      css.display = "grid"
    } else {
      css.display = "flex"
      css.flexDirection = al.direction ?? (al.mode === "VERTICAL" ? "column" : "row")
      css.flexWrap = al.wrap ?? "nowrap"
    }
    if (al.justifyContent) css.justifyContent = al.justifyContent
    if (al.alignItems) css.alignItems = al.alignItems
    if (al.gap) css.gap = al.gap
    if (al.sizingHorizontal === "HUG") css.width = "fit-content"
    if (al.sizingVertical === "HUG") css.height = "fit-content"
  }
  return css
}

function className(name: string): string {
  const c = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
  return c || "layer"
}

function generateCSS(name: string, detail: Detail, css: Css): string {
  const { styles, layout, typography } = detail
  const l: string[] = []
  if (css.position === "absolute") {
    l.push(`  position: absolute;`)
    l.push(`  left: ${layout.position.x}px;`)
    l.push(`  top: ${layout.position.y}px;`)
  }
  l.push(`  width: ${css.width};`)
  l.push(`  height: ${css.height};`)
  if (styles.backgroundColor && styles.backgroundColor !== "transparent") {
    const prop = styles.backgroundColor.includes("gradient(") ? "background" : "background-color"
    l.push(`  ${prop}: ${styles.backgroundColor};`)
  }
  if (styles.borderRadius) l.push(`  border-radius: ${styles.borderRadius};`)
  if (styles.borderWidth && styles.borderWidth !== "0px") {
    l.push(`  border-width: ${styles.borderWidth};`)
    l.push(`  border-style: solid;`)
    if (styles.borderColor) l.push(`  border-color: ${styles.borderColor};`)
  }
  if (styles.boxShadow) l.push(`  box-shadow: ${styles.boxShadow};`)
  if (styles.opacity !== undefined && styles.opacity !== 1) l.push(`  opacity: ${styles.opacity};`)
  const blur = styles.effects?.find((e) => e.type === "LAYER_BLUR")?.properties[0]?.value
  if (blur) l.push(`  filter: blur(${blur});`)
  const bgBlur = styles.effects?.find((e) => e.type === "BACKGROUND_BLUR")?.properties[0]?.value
  if (bgBlur) l.push(`  backdrop-filter: blur(${bgBlur});`)
  if (layout.padding) {
    const p = layout.padding
    l.push(`  padding: ${p.top}px ${p.right}px ${p.bottom}px ${p.left}px;`)
  }
  if (typography) {
    l.push(`  font-family: ${typography.fontFamily};`)
    l.push(`  font-size: ${typography.fontSize};`)
    l.push(`  font-weight: ${typography.fontWeight};`)
    l.push(`  line-height: ${typography.lineHeight};`)
    l.push(`  letter-spacing: ${typography.letterSpacing};`)
    l.push(`  color: ${typography.color};`)
    l.push(`  text-align: ${typography.textAlign};`)
  }
  if (css.display) l.push(`  display: ${css.display};`)
  if (css.flexDirection) l.push(`  flex-direction: ${css.flexDirection};`)
  if (css.flexWrap) l.push(`  flex-wrap: ${css.flexWrap};`)
  if (css.justifyContent) l.push(`  justify-content: ${css.justifyContent};`)
  if (css.alignItems) l.push(`  align-items: ${css.alignItems};`)
  if (css.gap) l.push(`  gap: ${css.gap};`)
  return `.${className(name)} {\n${l.join("\n")}\n}`
}

function sizeToTailwind(prefix: "w" | "h", value: string): string {
  if (value === "fit-content") return `${prefix}-fit`
  const m = /^(\d+(?:\.\d+)?)px$/.exec(value)
  return m ? `${prefix}-[${m[1]}px]` : `${prefix}-[${value}]`
}

function gapToTailwind(v: string): string {
  const n = parseFloat(v)
  if (Number.isNaN(n)) return `gap-[${v}]`
  const s = n / 4
  return Number.isInteger(s) && s >= 0 && s <= 96 ? `gap-${s}` : `gap-[${v}]`
}

const JUSTIFY: Record<string, string> = {
  "flex-start": "justify-start",
  "flex-end": "justify-end",
  center: "justify-center",
  "space-between": "justify-between",
}
const ITEMS: Record<string, string> = {
  "flex-start": "items-start",
  "flex-end": "items-end",
  center: "items-center",
  baseline: "items-baseline",
  stretch: "items-stretch",
}

const noSpaces = (s: string) => s.replace(/\s+/g, "_")

function generateTailwind(detail: Detail, css: Css): string {
  const { styles, layout, typography } = detail
  const parts: string[] = []
  if (css.position === "absolute") {
    parts.push("absolute", `left-[${layout.position.x}px]`, `top-[${layout.position.y}px]`)
  }
  if (css.display === "flex") {
    parts.push("flex")
    if (css.flexDirection === "column") parts.push("flex-col")
    if (css.flexWrap === "wrap") parts.push("flex-wrap")
  } else if (css.display === "grid") {
    parts.push("grid")
  }
  if (css.display) {
    if (css.justifyContent && JUSTIFY[css.justifyContent]) parts.push(JUSTIFY[css.justifyContent])
    if (css.alignItems && ITEMS[css.alignItems]) parts.push(ITEMS[css.alignItems])
    if (css.gap) parts.push(gapToTailwind(css.gap))
  }
  parts.push(sizeToTailwind("w", css.width), sizeToTailwind("h", css.height))

  const bg = styles.backgroundColor
  if (bg && bg !== "transparent") {
    parts.push(`bg-[${noSpaces(bg)}]`)
  }
  if (styles.borderRadius) {
    const r = styles.borderRadius
    if (r === "8px") parts.push("rounded-lg")
    else if (r === "12px") parts.push("rounded-xl")
    else if (r === "16px") parts.push("rounded-2xl")
    else parts.push(`rounded-[${noSpaces(r)}]`)
  }
  if (styles.borderWidth && styles.borderWidth !== "0px") {
    parts.push(`border-[${styles.borderWidth}]`)
    if (styles.borderColor) parts.push(`border-[${noSpaces(styles.borderColor)}]`)
  }
  if (styles.boxShadow) parts.push(`shadow-[${noSpaces(styles.boxShadow)}]`)
  if (styles.opacity !== undefined && styles.opacity !== 1) parts.push(`opacity-[${styles.opacity}]`)
  const blur = styles.effects?.find((e) => e.type === "LAYER_BLUR")?.properties[0]?.value
  if (blur) parts.push(`blur-[${blur}]`)
  const bgBlur = styles.effects?.find((e) => e.type === "BACKGROUND_BLUR")?.properties[0]?.value
  if (bgBlur) parts.push(`backdrop-blur-[${bgBlur}]`)

  if (layout.padding) {
    const p = layout.padding
    if (p.top === p.right && p.right === p.bottom && p.bottom === p.left) {
      parts.push(`p-${Math.round(p.top / 4)}`)
    } else {
      parts.push(`px-${Math.round(p.left / 4)}`, `py-${Math.round(p.top / 4)}`)
    }
  }
  if (typography) {
    parts.push("font-sans", `text-[${typography.fontSize}]`)
    const fw = Number(typography.fontWeight)
    if (fw >= 700) parts.push("font-bold")
    else if (fw >= 600) parts.push("font-semibold")
    parts.push(`leading-[${typography.lineHeight}]`)
    parts.push(`tracking-[${typography.letterSpacing}]`)
    parts.push(`text-[${noSpaces(typography.color)}]`)
  }
  return parts.join(" ")
}

const q = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`

function cssSizeToReact(v: string): string {
  const m = /^(\d+(?:\.\d+)?)px$/.exec(v)
  return m ? m[1] : q(v)
}

function generateReact(detail: Detail, css: Css, type: MappedLayer["type"]): string {
  const { styles, layout, typography } = detail
  const props: string[] = []
  if (css.position === "absolute") {
    props.push(`position: 'absolute'`, `left: ${layout.position.x}`, `top: ${layout.position.y}`)
  }
  props.push(`width: ${cssSizeToReact(css.width)}`, `height: ${cssSizeToReact(css.height)}`)
  if (styles.backgroundColor && styles.backgroundColor !== "transparent") {
    const key = styles.backgroundColor.includes("gradient(") ? "background" : "backgroundColor"
    props.push(`${key}: ${q(styles.backgroundColor)}`)
  }
  if (styles.borderRadius) props.push(`borderRadius: ${q(styles.borderRadius)}`)
  if (styles.borderWidth && styles.borderWidth !== "0px") {
    props.push(`borderWidth: ${parseFloat(styles.borderWidth)}`, `borderStyle: 'solid'`)
    if (styles.borderColor) props.push(`borderColor: ${q(styles.borderColor)}`)
  }
  if (styles.boxShadow) props.push(`boxShadow: ${q(styles.boxShadow)}`)
  if (styles.opacity !== undefined && styles.opacity !== 1) props.push(`opacity: ${styles.opacity}`)
  const blur = styles.effects?.find((e) => e.type === "LAYER_BLUR")?.properties[0]?.value
  if (blur) props.push(`filter: 'blur(${blur})'`)
  const bgBlur = styles.effects?.find((e) => e.type === "BACKGROUND_BLUR")?.properties[0]?.value
  if (bgBlur) props.push(`backdropFilter: 'blur(${bgBlur})'`)
  if (layout.padding) {
    const p = layout.padding
    props.push(`padding: '${p.top}px ${p.right}px ${p.bottom}px ${p.left}px'`)
  }
  if (typography) {
    props.push(
      `fontFamily: ${q(typography.fontFamily)}`,
      `fontSize: ${q(typography.fontSize)}`,
      `fontWeight: ${JSON.stringify(typography.fontWeight)}`,
      `lineHeight: ${q(typography.lineHeight)}`,
      `letterSpacing: ${q(typography.letterSpacing)}`,
      `color: ${q(typography.color)}`,
      `textAlign: ${q(typography.textAlign)}`,
    )
  }
  if (css.display) props.push(`display: ${q(css.display)}`)
  if (css.flexDirection) props.push(`flexDirection: ${q(css.flexDirection)}`)
  if (css.flexWrap) props.push(`flexWrap: ${q(css.flexWrap)}`)
  if (css.justifyContent) props.push(`justifyContent: ${q(css.justifyContent)}`)
  if (css.alignItems) props.push(`alignItems: ${q(css.alignItems)}`)
  if (css.gap) props.push(`gap: ${q(css.gap)}`)
  const style = `style={{ ${props.join(", ")} }}`

  if (type === "TEXT") {
    const chars = typography?.characters ?? ""
    const body = /[<>{}&]/.test(chars) ? `{${JSON.stringify(chars)}}` : chars
    return `<p ${style}>${body}</p>`
  }
  return `<div ${style} />`
}

export function generateCode(input: {
  name: string
  type: MappedLayer["type"]
  detail: Detail
}): CodeJson {
  const css = buildCss(input.detail)
  return {
    css: generateCSS(input.name, input.detail, css),
    tailwind: generateTailwind(input.detail, css),
    react: generateReact(input.detail, css, input.type),
  }
}
