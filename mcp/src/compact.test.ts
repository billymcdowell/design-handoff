import assert from "node:assert/strict"
import { test } from "node:test"
import { compactLayer, layerTree } from "./compact.js"
import type { Layer, LayerDetail } from "./types.js"

const noCode = { includeCode: false, codeFormats: [] }

function layer(id: string, extra: Partial<Layer> = {}): Layer {
  return { id, frame: "f", name: id, type: "FRAME", x: 0, y: 0, width: 10, height: 10, ...extra }
}

test("drops default values and keeps what was set", () => {
  const detail: LayerDetail = {
    id: "d",
    layer: "a",
    layout: {
      position: { x: 0, y: 0 },
      dimensions: { width: 10, height: 10 },
      padding: { top: 8, right: 16, bottom: 8, left: 16 },
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
      autoLayout: { mode: "HORIZONTAL", direction: "row", gap: "8px", wrap: "nowrap" },
      constraints: { horizontal: "MIN", vertical: "MIN" },
    },
    styles: {
      backgroundColor: "#3366ff",
      backgroundColorToken: { id: "v1", name: "Brand/Primary", cssVar: "--brand-primary" },
      borderRadius: "0px",
      borderWidth: "0px",
      borderColor: "#000000",
      opacity: 1,
    },
    code: { css: ".a {}" },
  }
  assert.deepEqual(compactLayer(layer("a"), detail, noCode), {
    id: "a",
    name: "a",
    type: "FRAME",
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    layout: { padding: "8 16", autoLayout: { mode: "HORIZONTAL", direction: "row", gap: "8px" } },
    styles: { backgroundColor: "#3366ff", backgroundColorToken: "Brand/Primary" },
  })
})

test("text runs list only what differs from the main style", () => {
  const run = {
    fontFamily: "Inter",
    fontSize: "16px",
    fontWeight: 400,
    lineHeight: "normal",
    letterSpacing: "0px",
    color: "#111111",
    textDecoration: "none",
    textTransform: "none",
  }
  const detail: LayerDetail = {
    id: "d",
    layer: "t",
    typography: {
      ...run,
      textAlign: "left",
      characters: "Total: $10",
      segments: [
        { ...run, characters: "Total: " },
        { ...run, characters: "$10", fontWeight: 700, color: "#3366ff" },
      ],
    },
  }
  assert.deepEqual(compactLayer(layer("t", { type: "TEXT" }), detail, noCode).typography, {
    text: "Total: $10",
    fontFamily: "Inter",
    fontSize: "16px",
    fontWeight: 400,
    color: "#111111",
    runs: [{ text: "Total: " }, { text: "$10", fontWeight: 700, color: "#3366ff" }],
  })
})

test("nests layers under their parents in layer order", () => {
  const layers = [
    layer("child-2", { parent: "root", sort_order: 3 }),
    layer("root", { sort_order: 0 }),
    layer("child-1", { parent: "root", sort_order: 1 }),
    layer("grandchild", { parent: "child-1", sort_order: 2 }),
    layer("orphan", { parent: "missing", sort_order: 4 }),
  ]
  const tree = layerTree(layers, new Map(), noCode)
  const shape = (nodes: ReturnType<typeof layerTree>): unknown =>
    nodes.map((n) => (n.children ? { [n.id]: shape(n.children) } : n.id))
  assert.deepEqual(shape(tree), [{ root: [{ "child-1": ["grandchild"] }, "child-2"] }, "orphan"])
})
