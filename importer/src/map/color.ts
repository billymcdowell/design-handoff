import type { ZColor, ZGradient } from "../zeplin/types.js"

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

const num = (n: unknown, fallback = 0): number =>
  typeof n === "number" && Number.isFinite(n) ? n : fallback

/** Zeplin colour (r/g/b 0–255, a 0–1) → "rgba(r, g, b, a)" (plugin format). */
export function colorToCss(c: ZColor | undefined | null): string | undefined {
  if (!c || typeof c !== "object") return undefined
  const ch = (n: unknown) => Math.round(clamp(num(n), 0, 255))
  const a = Math.round(clamp(num(c.a, 1), 0, 1) * 1000) / 1000
  return `rgba(${ch(c.r)}, ${ch(c.g)}, ${ch(c.b)}, ${a})`
}

/** Zeplin gradient → CSS gradient string; undefined when it can't be derived. */
export function gradientToCss(g: ZGradient | undefined): string | undefined {
  if (!g || !Array.isArray(g.color_stops) || g.color_stops.length === 0) return undefined
  const stops = g.color_stops
    .map((s) => {
      const css = colorToCss(s?.color)
      if (!css) return undefined
      return `${css} ${Math.round(clamp(num(s.position), 0, 1) * 10000) / 100}%`
    })
    .filter((s): s is string => s !== undefined)
  if (stops.length === 0) return undefined
  const type = g.type
  if (type === "linear") {
    // Zeplin angle: degrees, 0 = left→right style; CSS: 0deg = bottom→top.
    // Zeplin's documented angle is clockwise from "to right"; CSS = angle + 90.
    const angle = Math.round((num(g.angle) + 90) * 100) / 100
    return `linear-gradient(${angle}deg, ${stops.join(", ")})`
  }
  if (type === "radial") return `radial-gradient(circle, ${stops.join(", ")})`
  if (type === "angular") return `conic-gradient(${stops.join(", ")})`
  return undefined
}
