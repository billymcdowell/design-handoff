// Zeplin design tokens → one FoundationSource (`zeplin:<projectId>`).
//
// Origin choices (the web app derives counts and grouping from them):
//   colors      → origin "paint", value {kind:"color"}: counted in styles_count and
//                 shown in the per-source "Styles" group, like Figma paint styles.
//   text_styles → origin "text": styles_count, "Styles" group, like Figma text styles.
//   spacing     → origin "variable" with collectionName "Spacing", one "Default" mode
//                 and valuesByMode: Zeplin spacing tokens are plain named numbers,
//                 which is what Figma FLOAT variables are. Counted in variables_count
//                 and shown as a named collection (the sole "Default" mode is hidden
//                 by the viewer). The preview needs category "number" + numberKind.

import type { ZDesignTokens } from "../zeplin/types.js"
import type { FoundationSemanticValue, FoundationSource, FoundationToken } from "./types.js"

const SPACING_MODE = { modeId: "default", name: "Default" }

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const toHex = (n: number) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, "0")

export interface ParsedColor {
  r: number
  g: number
  b: number
  a: number
}

/** Parse rgb()/rgba() (comma or space syntax, % alpha) and #rgb/#rgba/#rrggbb/#rrggbbaa. */
export function parseCssColor(input: string): ParsedColor | null {
  const s = input.trim()
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s)
  if (hex) {
    let h = hex[1]!
    if (h.length <= 4) h = [...h].map((c) => c + c).join("")
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16)
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 }
  }
  const fn = /^rgba?\(\s*([^)]*)\)$/i.exec(s)
  if (fn) {
    const parts = fn[1]!.split(/[\s,/]+/).filter(Boolean)
    if (parts.length < 3 || parts.length > 4) return null
    const ch = (p: string) => (p.endsWith("%") ? (parseFloat(p) / 100) * 255 : parseFloat(p))
    const [r, g, b] = [ch(parts[0]!), ch(parts[1]!), ch(parts[2]!)]
    let a = 1
    if (parts[3] !== undefined) {
      a = parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : parseFloat(parts[3])
    }
    if ([r, g, b, a].some((v) => !Number.isFinite(v))) return null
    return { r: clamp(r, 0, 255), g: clamp(g, 0, 255), b: clamp(b, 0, 255), a: clamp(a, 0, 1) }
  }
  return null
}

function weightName(w: number): string {
  if (w <= 150) return "Thin"
  if (w <= 250) return "ExtraLight"
  if (w <= 350) return "Light"
  if (w <= 450) return "Regular"
  if (w <= 550) return "Medium"
  if (w <= 650) return "SemiBold"
  if (w <= 750) return "Bold"
  if (w <= 850) return "ExtraBold"
  return "Black"
}

const px = (n: number | undefined, fallback: string) =>
  typeof n === "number" && Number.isFinite(n) ? `${n}px` : fallback

export function mapDesignTokens(
  tokens: ZDesignTokens,
  source: { projectId: string; projectName: string },
): FoundationSource {
  const fileKey = `zeplin:${source.projectId}`
  const fileName = `Zeplin / ${source.projectName}`
  const out: Record<string, FoundationToken> = {}
  const base = { sourceFileKey: fileKey, sourceFileName: fileName }

  for (const [name, t] of Object.entries(tokens.colors ?? {})) {
    const c = typeof t?.value === "string" ? parseCssColor(t.value) : null
    if (!c) continue
    const id = `${fileKey}:color:${name}`
    const css = `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${Math.round(c.a * 1000) / 1000})`
    const value: FoundationSemanticValue = {
      kind: "color",
      hex: `#${toHex(c.r)}${toHex(c.g)}${toHex(c.b)}`,
      css,
    }
    out[id] = { id, name, ...base, category: "color", origin: "paint", value, css }
  }

  for (const [name, t] of Object.entries(tokens.spacing ?? {})) {
    if (typeof t?.value !== "number" || !Number.isFinite(t.value)) continue
    const id = `${fileKey}:spacing:${name}`
    out[id] = {
      id,
      name,
      ...base,
      category: "number",
      numberKind: "spacing",
      origin: "variable",
      collectionName: "Spacing",
      modes: [SPACING_MODE],
      valuesByMode: { [SPACING_MODE.modeId]: { kind: "number", value: t.value } },
      css: `${t.value}px`,
    }
  }

  for (const [name, t] of Object.entries(tokens.text_styles ?? {})) {
    const v = t?.value
    if (!v) continue
    const weight = v.font?.weight ?? 400
    const value = {
      kind: "text" as const,
      family: v.font?.family ?? "",
      style: weightName(weight),
      size: v.font?.size ?? 0,
      weight,
      lineHeight: px(v.line_height, "auto"),
      letterSpacing: px(v.letter_spacing, "0px"),
    }
    const id = `${fileKey}:text:${name}`
    out[id] = {
      id,
      name,
      ...base,
      category: "typography",
      origin: "text",
      value,
      css: `font-family: ${value.family}; font-size: ${value.size}px; font-weight: ${value.weight}; line-height: ${value.lineHeight}; letter-spacing: ${value.letterSpacing}`,
    }
  }

  return { fileKey, fileName, updatedAt: new Date().toISOString(), tokens: out }
}
