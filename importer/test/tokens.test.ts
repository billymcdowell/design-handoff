import { test } from "node:test"
import assert from "node:assert/strict"
import { mapDesignTokens, parseCssColor, mergeFoundationSource, countCatalogTokens } from "../src/tokens/index.js"
import type { FoundationSource, FoundationsStoredData } from "../src/tokens/index.js"
import type { ZDesignTokens } from "../src/zeplin/types.js"

const ZT: ZDesignTokens = {
  colors: {
    yellow: { value: "rgb(255, 255, 0)" },
    "glass": { value: "rgba(0, 128, 255, 0.5)" },
    hexy: { value: "#1a2B3c" },
    broken: { value: "nonsense" },
  },
  spacing: { "space-4": { value: 16 } },
  text_styles: {
    "header-h1": {
      value: { font: { family: "Inter", size: 32, weight: 700 }, line_height: 40, letter_spacing: 0.5 },
    },
  },
}
const SRC = { projectId: "p1", projectName: "Mobile App" }

test("color parsing", () => {
  assert.deepEqual(parseCssColor("rgb(255, 255, 0)"), { r: 255, g: 255, b: 0, a: 1 })
  assert.deepEqual(parseCssColor("rgba(0, 128, 255, 0.5)"), { r: 0, g: 128, b: 255, a: 0.5 })
  assert.deepEqual(parseCssColor("#fff"), { r: 255, g: 255, b: 255, a: 1 })
  assert.equal(parseCssColor("#1a2B3c")?.g, 0x2b)
  assert.equal(parseCssColor("#ff000080")?.a.toFixed(2), "0.50")
  assert.equal(parseCssColor("nope"), null)
})

test("maps colors, spacing and text styles", () => {
  const s = mapDesignTokens(ZT, SRC)
  assert.equal(s.fileKey, "zeplin:p1")
  assert.equal(s.fileName, "Zeplin / Mobile App")
  assert.equal(Object.keys(s.tokens).length, 5) // broken color skipped
  const y = s.tokens["zeplin:p1:color:yellow"]!
  assert.equal(y.category, "color")
  assert.equal(y.origin, "paint")
  assert.deepEqual(y.value, { kind: "color", hex: "#ffff00", css: "rgba(255, 255, 0, 1)" })
  assert.equal((s.tokens["zeplin:p1:color:hexy"]!.value as { hex: string }).hex, "#1a2b3c")
  const sp = s.tokens["zeplin:p1:spacing:space-4"]!
  assert.equal(sp.category, "number")
  assert.equal(sp.numberKind, "spacing")
  assert.equal(sp.origin, "variable")
  assert.deepEqual(sp.valuesByMode, { default: { kind: "number", value: 16 } })
  const t = s.tokens["zeplin:p1:text:header-h1"]!
  assert.equal(t.origin, "text")
  assert.deepEqual(t.value, {
    kind: "text", family: "Inter", style: "Bold", size: 32, weight: 700,
    lineHeight: "40px", letterSpacing: "0.5px",
  })
  assert.match(t.css!, /font-family: Inter; font-size: 32px; font-weight: 700/)
})

const figma: FoundationSource = {
  fileKey: "figkey",
  fileName: "Brand",
  updatedAt: "2024-01-01T00:00:00.000Z",
  tokens: {
    "VariableID:1": {
      id: "VariableID:1", name: "yellow", sourceFileKey: "figkey", sourceFileName: "Brand",
      category: "color", origin: "variable", collectionName: "Colors",
      modes: [{ modeId: "m", name: "Default" }],
      valuesByMode: { m: { kind: "color", hex: "#ffff00", css: "rgba(255, 255, 0, 1)" } },
    },
  },
}
const existing = (): FoundationsStoredData => mergeFoundationSource(undefined, figma).data

test("merge leaves other sources untouched and collision-prefixes names", () => {
  const before = existing()
  const m = mergeFoundationSource(before, mapDesignTokens(ZT, SRC))
  assert.equal(m.created, true)
  assert.equal(m.skipped, false)
  assert.equal(m.historyEntry?.summary.kind, "initial")
  assert.deepEqual(m.data.sources.figkey, before.sources.figkey)
  assert.equal(m.data.catalog["VariableID:1"]!.name, "Brand / yellow")
  assert.equal(m.data.catalog["zeplin:p1:color:yellow"]!.name, "Zeplin / Mobile App / yellow")
  assert.equal(m.data.catalog["zeplin:p1:text:header-h1"]!.name, "header-h1")
  assert.deepEqual(countCatalogTokens(m.data.catalog), { variables_count: 2, styles_count: 4 })
  assert.equal(m.data.history.length, 2)
})

test("identical re-merge skips; changed value yields a diff entry", () => {
  const first = mergeFoundationSource(existing(), mapDesignTokens(ZT, SRC))
  const again = mergeFoundationSource(first.data, mapDesignTokens(ZT, SRC))
  assert.equal(again.skipped, true)
  assert.equal(again.historyEntry, null)
  assert.equal(again.data.history.length, first.data.history.length)

  const changed = mapDesignTokens(
    { ...ZT, colors: { ...ZT.colors, yellow: { value: "rgb(250, 250, 0)" } }, spacing: {} },
    SRC,
  )
  const m = mergeFoundationSource(first.data, changed)
  assert.equal(m.skipped, false)
  assert.equal(m.created, false)
  assert.equal(m.historyEntry?.summary.kind, "diff")
  assert.equal(m.changed, 1)
  assert.equal(m.removed, 1)
  assert.equal(m.added, 0)
  assert.equal(m.historyEntry!.summary.changed[0]!.id, "zeplin:p1:color:yellow")
  assert.ok(m.data.sources.figkey)
})

test("history is capped at 50", () => {
  let data = existing()
  for (let i = 0; i < 60; i++) {
    data = mergeFoundationSource(data, mapDesignTokens({ spacing: { s: { value: i } } }, SRC)).data
  }
  assert.equal(data.history.length, 50)
})
