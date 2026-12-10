import { beforeEach, describe, expect, test } from "vitest"
import "../test/figmaStub"
import { nodeToLayerDetail } from "./cssEngine"
import { clearLookupCaches } from "./lookups"

const figmaGlobal = globalThis as unknown as {
  figma: Record<string, unknown> & { mixed: symbol }
}
figmaGlobal.figma.variables = {
  async getVariableByIdAsync(id: string) {
    return id === "var-brand" ? { id, name: "Brand/Primary", codeSyntax: {} } : null
  },
}
figmaGlobal.figma.getStyleByIdAsync = async () => null

beforeEach(() => clearLookupCaches())

const identity = (x = 0, y = 0): Transform => [
  [1, 0, x],
  [0, 1, y],
]

/** A freeform rectangle with nothing set; tests add what they need. */
function rect(extra: Record<string, unknown> = {}): SceneNode {
  return {
    id: "1:1",
    name: "Card / Primary",
    type: "RECTANGLE",
    visible: true,
    parent: null,
    width: 100,
    height: 40,
    x: 10,
    y: 20,
    absoluteTransform: identity(10, 20),
    rotation: 0,
    opacity: 1,
    fills: [],
    strokes: [],
    strokeWeight: 1,
    strokeAlign: "INSIDE",
    effects: [],
    effectStyleId: "",
    cornerRadius: 0,
    ...extra,
  } as unknown as SceneNode
}

const solid = (r: number, g: number, b: number, extra: Record<string, unknown> = {}) => ({
  type: "SOLID",
  visible: true,
  opacity: 1,
  blendMode: "NORMAL",
  color: { r, g, b },
  ...extra,
})

describe("nodeToLayerDetail", () => {
  test("a layer without fills has no background in specs or code", async () => {
    const detail = await nodeToLayerDetail(rect())
    expect(detail!.styles.backgroundColor).toBeUndefined()
    expect(detail!.code.css).not.toContain("background")
    expect(detail!.code.css).toMatch(/^\.card-primary \{/)
  })

  test("fill opacity, layer opacity, outside strokes and shadows reach the code", async () => {
    const detail = await nodeToLayerDetail(
      rect({
        fills: [solid(1, 0, 0, { opacity: 0.5 })],
        opacity: 0.8,
        strokes: [solid(0, 0, 0)],
        strokeWeight: 2,
        strokeAlign: "OUTSIDE",
        effects: [
          {
            type: "DROP_SHADOW",
            visible: true,
            offset: { x: 0, y: 2 },
            radius: 4,
            spread: 1,
            color: { r: 0, g: 0, b: 0, a: 0.5 },
          },
          {
            type: "INNER_SHADOW",
            visible: true,
            offset: { x: 0, y: 1 },
            radius: 0,
            color: { r: 1, g: 1, b: 1, a: 1 },
          },
        ],
        cornerRadius: 8,
      }),
    )
    const { css, react, tailwind } = detail!.code
    expect(detail!.styles.opacity).toBe(0.8)
    expect(css).toContain("background-color: rgba(255, 0, 0, 0.5);")
    expect(css).toContain("opacity: 0.8;")
    expect(css).toContain("outline: 2px solid #000000;")
    expect(css).not.toContain("border-width")
    expect(css).toContain(
      "box-shadow: 0px 2px 4px 1px rgba(0, 0, 0, 0.5), inset 0px 1px 0px 0px #ffffff;",
    )
    expect(css).toContain("border-radius: 8px;")
    expect(react).toContain("opacity: 0.8")
    expect(react).toContain('outline: "2px solid #000000"')
    expect(react).toContain("borderRadius: 8")
    expect(tailwind).toContain("opacity-80")
    expect(tailwind).toContain("rounded-lg")
    expect(tailwind).toContain("[outline:2px_solid_#000000]")
    expect(tailwind).toContain("shadow-[0px_2px_4px_1px_rgba(0,_0,_0,_0.5),_inset_0px_1px_0px_0px_#ffffff]")
  })

  test("a colour bound to a variable is written as var() with the value as fallback", async () => {
    const detail = await nodeToLayerDetail(
      rect({
        fills: [
          solid(0.2, 0.4, 1, {
            boundVariables: { color: { type: "VARIABLE_ALIAS", id: "var-brand" } },
          }),
        ],
      }),
    )
    expect(detail!.styles.backgroundColorToken).toEqual({
      id: "var-brand",
      name: "Brand/Primary",
      cssVar: "--brand-primary",
    })
    expect(detail!.code.css).toContain("background-color: var(--brand-primary, #3366ff);")
    expect(detail!.code.tailwind).toContain("bg-[color:var(--brand-primary,_#3366ff)]")
  })

  test("a rotated layer keeps its own size and gets a rotate()", async () => {
    // 90° counter-clockwise: the 100×40 box covers 40×100 on the canvas.
    const detail = await nodeToLayerDetail(
      rect({
        rotation: 90,
        absoluteTransform: [
          [0, 1, 10],
          [-1, 0, 120],
        ],
      }),
    )
    expect(detail!.width).toBe(40)
    expect(detail!.height).toBe(100)
    const css = detail!.code.css
    expect(css).toContain("transform: rotate(-90deg);")
    expect(css).toContain("width: 100px;")
    expect(css).toContain("height: 40px;")
    // Same centre as the rotated shape: x 10 + (40 - 100) / 2.
    expect(css).toContain("left: -20px;")
  })

  test("mixed text reports its longest run and every run", async () => {
    const segment = (characters: string, fontSize: number, fontWeight: number) => ({
      characters,
      start: 0,
      end: characters.length,
      fontName: { family: "Inter Display", style: "Regular" },
      fontSize,
      fontWeight,
      lineHeight: { unit: "AUTO" },
      letterSpacing: { unit: "PERCENT", value: -2 },
      fills: [solid(0.1, 0.1, 0.1)],
      textDecoration: "NONE",
      textCase: "ORIGINAL",
    })
    const text = rect({
      type: "TEXT",
      name: "Price",
      characters: "Total price: $10",
      fontName: figmaGlobal.figma.mixed,
      fontSize: figmaGlobal.figma.mixed,
      fontWeight: figmaGlobal.figma.mixed,
      textAlignHorizontal: "LEFT",
      textStyleId: "",
      getStyledTextSegments: () => [
        segment("Total price: ", 16, 400),
        segment("$10", 24, 700),
      ],
      fills: [solid(0.1, 0.1, 0.1)],
    })
    const detail = await nodeToLayerDetail(text)
    const t = detail!.typography!
    expect(t.fontFamily).toBe("Inter Display")
    expect(t.fontSize).toBe("16px")
    expect(t.fontWeight).toBe(400)
    expect(t.lineHeight).toBe("normal")
    expect(t.letterSpacing).toBe("-0.02em")
    expect(t.segments?.map((s) => [s.characters, s.fontSize, s.fontWeight])).toEqual([
      ["Total price: ", "16px", 400],
      ["$10", "24px", 700],
    ])
    expect(detail!.styles.backgroundColor).toBeUndefined()
    expect(detail!.code.css).toContain('font-family: "Inter Display";')
    expect(detail!.code.css).toContain("line-height: normal;")
    expect(detail!.code.css).toContain("letter-spacing: -0.02em;")
    expect(detail!.code.react).toContain('lineHeight: "normal"')
    expect(detail!.code.tailwind).toContain("leading-[normal]")
    expect(detail!.code.tailwind).toContain("tracking-[-0.02em]")
  })
})
