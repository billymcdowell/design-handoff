import { describe, expect, test } from "vitest"
import {
  blurCss,
  boxShadowCss,
  colorCss,
  cssClassName,
  cssVarName,
  fillsCss,
  letterSpacingCss,
  lineHeightCss,
  radiusCss,
  rotationCss,
  strokeCss,
  textShadowCss,
} from "./paint"

const red = { r: 1, g: 0, b: 0 }
const blue = { r: 0, g: 0, b: 1 }
const black = { r: 0, g: 0, b: 0, a: 1 }
const solid = (color: RGB, extra: Partial<SolidPaint> = {}) =>
  ({ type: "SOLID", color, visible: true, opacity: 1, blendMode: "NORMAL", ...extra }) as SolidPaint
const gradient = (
  type: GradientPaint["type"],
  gradientTransform: Transform = [
    [1, 0, 0],
    [0, 1, 0],
  ],
) =>
  ({
    type,
    visible: true,
    opacity: 1,
    blendMode: "NORMAL",
    gradientTransform,
    gradientStops: [
      { position: 0, color: { ...red, a: 1 } },
      { position: 1, color: { ...blue, a: 0.5 } },
    ],
  }) as GradientPaint

describe("colours", () => {
  test("opaque colours are hex, translucent ones rgba with the paint opacity", () => {
    expect(colorCss(red)).toBe("#ff0000")
    expect(colorCss(red, 0.5)).toBe("rgba(255, 0, 0, 0.5)")
    expect(colorCss({ ...blue, a: 0.5 }, 0.5)).toBe("rgba(0, 0, 255, 0.25)")
  })
})

describe("fills", () => {
  test("no visible fill means no background, not a made-up grey", () => {
    expect(fillsCss([])).toEqual({})
    expect(fillsCss([solid(red, { visible: false })])).toEqual({})
    expect(fillsCss([solid(red, { opacity: 0 })])).toEqual({})
  })

  test("the topmost fill is the last one, and an opaque one hides those below", () => {
    expect(fillsCss([solid(red), solid(blue)])).toEqual({ backgroundColor: "#0000ff" })
  })

  test("a translucent fill over another becomes layered backgrounds", () => {
    expect(fillsCss([solid(red), solid(blue, { opacity: 0.5 })])).toEqual({
      background:
        "linear-gradient(rgba(0, 0, 255, 0.5), rgba(0, 0, 255, 0.5)), #ff0000",
    })
  })

  test("linear gradients get their angle from the handles", () => {
    expect(fillsCss([gradient("GRADIENT_LINEAR")])).toEqual({
      background: "linear-gradient(90deg, #ff0000 0%, rgba(0, 0, 255, 0.5) 100%)",
    })
    // Top to bottom.
    const vertical = fillsCss([
      gradient("GRADIENT_LINEAR", [
        [0, 1, 0],
        [-1, 0, 1],
      ]),
    ])
    expect(vertical.background).toMatch(/^linear-gradient\(180deg, /)
  })

  test("radial and angular gradients, and image fills are flagged", () => {
    expect(fillsCss([gradient("GRADIENT_RADIAL")]).background).toMatch(
      /^radial-gradient\(ellipse at 50% 50%, /,
    )
    expect(fillsCss([gradient("GRADIENT_ANGULAR")]).background).toMatch(/^conic-gradient\(from /)
    expect(fillsCss([{ type: "IMAGE", visible: true, scaleMode: "FILL", imageHash: "x" } as ImagePaint])).toEqual({
      imageFill: true,
    })
  })
})

describe("strokes and corners", () => {
  test("no visible stroke means no border", () => {
    expect(strokeCss({ strokes: [], strokeWeight: 1 })).toBeNull()
    expect(strokeCss({ strokes: [solid(red)], strokeWeight: 0 })).toBeNull()
  })

  test("uniform, per-side and dashed strokes", () => {
    expect(strokeCss({ strokes: [solid(red)], strokeWeight: 1, strokeAlign: "OUTSIDE" })).toEqual({
      width: "1px",
      color: "#ff0000",
      style: "solid",
      align: "OUTSIDE",
    })
    expect(
      strokeCss({
        strokes: [solid(red)],
        strokeWeight: Symbol("mixed"),
        strokeTopWeight: 1,
        strokeRightWeight: 0,
        strokeBottomWeight: 2,
        strokeLeftWeight: 0,
        dashPattern: [4, 2],
      }),
    ).toEqual({ width: "1px 0px 2px 0px", color: "#ff0000", style: "dashed", align: "INSIDE" })
  })

  test("corner radii", () => {
    expect(radiusCss({ cornerRadius: 8 })).toBe("8px")
    expect(radiusCss({ cornerRadius: 0 })).toBeUndefined()
    expect(
      radiusCss({
        cornerRadius: Symbol("mixed"),
        topLeftRadius: 8,
        topRightRadius: 8,
        bottomRightRadius: 0,
        bottomLeftRadius: 0,
      }),
    ).toBe("8px 8px 0px 0px")
  })
})

describe("effects", () => {
  const drop = {
    type: "DROP_SHADOW",
    visible: true,
    offset: { x: 0, y: 4 },
    radius: 8,
    spread: 2,
    color: { ...black, a: 0.25 },
    blendMode: "NORMAL",
  } as DropShadowEffect
  const inner = {
    type: "INNER_SHADOW",
    visible: true,
    offset: { x: 0, y: 1 },
    radius: 0,
    color: { r: 1, g: 1, b: 1, a: 1 },
    blendMode: "NORMAL",
  } as InnerShadowEffect

  test("every shadow, with spread and inset", () => {
    expect(boxShadowCss([drop, inner, { ...drop, visible: false }])).toBe(
      "0px 4px 8px 2px rgba(0, 0, 0, 0.25), inset 0px 1px 0px 0px #ffffff",
    )
    expect(textShadowCss([drop, inner])).toBe("0px 4px 8px rgba(0, 0, 0, 0.25)")
  })

  test("blurs", () => {
    expect(
      blurCss([
        { type: "LAYER_BLUR", radius: 8, visible: true } as BlurEffect,
        { type: "BACKGROUND_BLUR", radius: 20, visible: true } as BlurEffect,
      ]),
    ).toEqual({ filter: "blur(4px)", backdropFilter: "blur(10px)" })
  })
})

describe("text", () => {
  test("letter spacing in percent becomes em instead of rounding to 0px", () => {
    expect(letterSpacingCss({ unit: "PERCENT", value: -2 })).toBe("-0.02em")
    expect(letterSpacingCss({ unit: "PIXELS", value: 0.5 })).toBe("0.5px")
    expect(letterSpacingCss({ unit: "PERCENT", value: 0 })).toBe("0px")
  })

  test("auto line height is `normal`", () => {
    expect(lineHeightCss({ unit: "AUTO" }, 16)).toBe("normal")
    expect(lineHeightCss({ unit: "PERCENT", value: 150 }, 16)).toBe("24px")
    expect(lineHeightCss({ unit: "PIXELS", value: 20.5 }, 16)).toBe("20.5px")
  })
})

describe("names", () => {
  test("class names are valid CSS identifiers", () => {
    expect(cssClassName("Button / Primary")).toBe("button-primary")
    expect(cssClassName("2 Column grid")).toBe("layer-2-column-grid")
    expect(cssClassName("Café Menü")).toBe("cafe-menu")
    expect(cssClassName("🎉")).toBe("layer")
  })

  test("token variables match the web app's foundations export", () => {
    expect(cssVarName({ name: "Brand/Primary 500" })).toBe("--brand-primary-500")
    expect(cssVarName({ name: "x", codeSyntax: { WEB: "var(--color-brand)" } })).toBe("--color-brand")
  })

  test("rotation turns the other way in CSS", () => {
    expect(rotationCss(15)).toBe("rotate(-15deg)")
    expect(rotationCss(0)).toBeUndefined()
  })
})
