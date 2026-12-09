import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import type { ZProjectExport, ZLayer, ZScreenVersion } from "../src/zeplin/types.js"
import type { MappedLayer } from "../src/model.js"
import { mapProject, mapScreenVersion } from "../src/map/index.js"

const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/project-export.json", import.meta.url), "utf8"),
) as ZProjectExport

const mapped = mapProject(fixture)
const home = mapped.screens[0]
const latest = home.versions[1]

function search(layers: MappedLayer[], id: string): MappedLayer | undefined {
  for (const l of layers) {
    if (l.zeplinId === id) return l
    const c = search(l.children, id)
    if (c) return c
  }
  return undefined
}

function find(layers: MappedLayer[], id: string): MappedLayer {
  const l = search(layers, id)
  if (!l) throw new Error(`no layer ${id}`)
  return l
}

test("project, sections and screens", () => {
  assert.equal(mapped.zeplinProjectId, "proj_1")
  assert.equal(mapped.name, "Acme Mobile")
  assert.deepEqual(mapped.sections, ["Onboarding", "Account"])
  assert.deepEqual(mapped.screens.map((s) => [s.name, s.sortOrder, s.sectionName]), [
    ["Home", 0, "Onboarding"],
    ["Login", 1, "Onboarding"],
    ["Settings", 2, "Account"],
  ])
})

test("unknown or missing sections are undefined and unused sections dropped", () => {
  const exp: ZProjectExport = {
    project: { id: "p", name: "P" },
    sections: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
    screens: [
      { screen: { id: "s1", name: "One", section: { id: "zzz" } }, versions: [] },
      { screen: { id: "s2", name: "Two" }, versions: [] },
      { screen: { id: "s3", name: "Three", section: { id: "b" } }, versions: [] },
    ],
  }
  const m = mapProject(exp)
  assert.deepEqual(m.sections, ["B"])
  assert.deepEqual(m.screens.map((s) => s.sectionName), [undefined, undefined, "B"])
})

test("versions are sorted oldest first with deterministic hashes", () => {
  assert.deepEqual(home.versions.map((v) => v.contentHash), ["zeplin:ver_home_1", "zeplin:ver_home_2"])
  assert.deepEqual(home.versions.map((v) => v.createdAt), [1700000000, 1700000500])
})

test("frame fields", () => {
  assert.equal(latest.name, "Home")
  assert.equal(latest.width, 375)
  assert.equal(latest.height, 812)
  assert.equal(latest.imageUrl, "https://cdn.zeplin.example/home2.png")
  assert.equal(latest.figmaUrl, "https://www.figma.com/file/abc123/Home?node-id=1-2")
  assert.equal(home.versions[0].figmaUrl, undefined)
})

test("figmaUrl only for https figma.com", () => {
  const base = { id: "v", image_url: "u", width: 1, height: 1 }
  const f = (url: string) => mapScreenVersion({ ...base, source_file_url: url } as ZScreenVersion, "S").figmaUrl
  assert.equal(f("http://figma.com/file/x"), undefined)
  assert.equal(f("https://evilfigma.com/file/x"), undefined)
  assert.equal(f("https://sketch.cloud/s/abc"), undefined)
  assert.equal(f("not a url"), undefined)
  assert.equal(f("https://figma.com/file/x"), "https://figma.com/file/x")
})

test("layer types, order and absolute coordinates", () => {
  assert.deepEqual(latest.layers.map((l) => [l.name, l.type, l.sortOrder]), [
    ["Header", "FRAME", 0],
    ["Card", "RECTANGLE", 1],
    ["Primary Button", "INSTANCE", 2],
  ])
  const title = find(latest.layers, "l_title")
  assert.equal(title.type, "TEXT")
  // no rect.absolute: parent abs (0,0) + rect (16,20)
  assert.deepEqual([title.x, title.y, title.width, title.height], [16, 20, 200, 32])
  // relative child of a group with absolute (16,700)
  const label = find(latest.layers, "l_button_label")
  assert.deepEqual([label.x, label.y], [136, 716])
  assert.equal(label.name, "Text")
  assert.equal(find(latest.layers, "l_button_bg").sortOrder, 0)
  assert.equal(label.sortOrder, 1)
  assert.equal(find(home.versions[0].layers, "o_bg").name, "Background")
})

test("group without layout or component is GROUP, nameless fallback", () => {
  const login = mapped.screens[1].versions[0]
  assert.equal(login.layers[0].type, "GROUP")
  assert.equal(login.layers[0].name, "Group")
})

test("figma node ids only for figma-sourced versions", () => {
  assert.equal(find(latest.layers, "l_title").figmaNodeId, "1:11")
  assert.equal(find(home.versions[0].layers, "o_bg").figmaNodeId, undefined)
})

test("shape styles", () => {
  const s = find(latest.layers, "l_card").detail.styles
  assert.equal(s.backgroundColor, "rgba(243, 244, 246, 1)")
  assert.equal(s.borderWidth, "2px")
  assert.equal(s.borderColor, "rgba(209, 213, 219, 1)")
  assert.equal(s.borderRadius, "12px 12px 4px 4px")
  assert.equal(
    s.boxShadow,
    "0px 4px 12px rgba(0, 0, 0, 0.25), inset 1px 1px 2px 1px rgba(255, 255, 255, 0.5)",
  )
  assert.equal(s.opacity, 0.9)
  assert.deepEqual(s.effects?.map((e) => [e.type, e.name]), [
    ["DROP_SHADOW", "Drop shadow"],
    ["INNER_SHADOW", "Inner shadow"],
    ["BACKGROUND_BLUR", "Background blur"],
  ])
  assert.deepEqual(s.effects?.[0].properties, [
    { label: "X", value: "0px" },
    { label: "Y", value: "4px" },
    { label: "Blur", value: "12px" },
    { label: "Spread", value: "0px" },
    { label: "Color", value: "rgba(0, 0, 0, 0.25)" },
  ])
  assert.deepEqual(s.effects?.[2].properties, [{ label: "Blur", value: "8px" }])
})

test("uniform corner radius is shorthand; gradient fill; border_radius", () => {
  const bg = find(latest.layers, "l_button_bg").detail.styles
  assert.equal(bg.borderRadius, "8px")
  assert.match(bg.backgroundColor!, /^linear-gradient\(180deg, rgba\(59, 130, 246, 1\) 0%, rgba\(37, 99, 235, 1\) 100%\)$/)
  assert.equal(find(latest.layers, "l_logo").detail.styles.borderRadius, "24px")
})

test("typography on text, null elsewhere, text has no background", () => {
  const t = find(latest.layers, "l_title").detail
  assert.deepEqual(t.typography, {
    fontFamily: "Inter",
    fontSize: "24px",
    fontWeight: 700,
    lineHeight: "32px",
    letterSpacing: "0.5px",
    color: "rgba(17, 24, 39, 1)",
    textAlign: "left",
    textDecoration: "none",
    textTransform: "none",
    characters: "Welcome back",
  })
  assert.equal(t.styles.backgroundColor, undefined)
  assert.equal(find(latest.layers, "l_card").detail.typography, null)
  assert.equal(find(latest.layers, "l_button_label").detail.typography?.textAlign, "center")
})

test("typography defaults for sparse text layers", () => {
  const layer: ZLayer = { id: "t", type: "text", rect: { x: 0, y: 0, width: 10, height: 10 }, fills: [{ type: "color", color: { r: 255, g: 0, b: 0, a: 1 } }] }
  const v = { id: "v", image_url: "u", width: 10, height: 10, layers: [layer] } as ZScreenVersion
  const t = mapScreenVersion(v, "S").layers[0].detail.typography!
  assert.equal(t.color, "rgba(255, 0, 0, 1)")
  assert.equal(t.lineHeight, "normal")
  assert.equal(t.letterSpacing, "0px")
  assert.equal(t.textAlign, "left")
  assert.equal(t.characters, "")
  const long = mapScreenVersion({ ...v, layers: [{ ...layer, content: "x".repeat(6000) }] }, "S")
  assert.equal(long.layers[0].detail.typography!.characters!.length, 5000)
})

test("layout: auto layout, padding, sizing", () => {
  const l = find(latest.layers, "l_header").detail.layout
  assert.deepEqual(l.position, { x: 0, y: 0 })
  assert.deepEqual(l.dimensions, { width: 375, height: 88 })
  assert.deepEqual(l.padding, { top: 20, right: 16, bottom: 20, left: 16 })
  assert.deepEqual(l.autoLayout, {
    mode: "HORIZONTAL",
    direction: "row",
    gap: "12px",
    justifyContent: "space-between",
    alignItems: "center",
    wrap: "nowrap",
    sizingHorizontal: "FILL",
    sizingVertical: "HUG",
  })
  assert.equal(find(latest.layers, "l_card").detail.layout.autoLayout, undefined)
})

test("grid and column layouts", () => {
  const mk = (layout: ZLayer["layout"]): MappedLayer => {
    const v = { id: "v", image_url: "u", width: 1, height: 1, layers: [{ id: "g", type: "group", rect: { x: 0, y: 0, width: 1, height: 1 }, layout }] } as ZScreenVersion
    return mapScreenVersion(v, "S").layers[0]
  }
  const col = mk({ direction: "column", distribution: "max", item_alignment: "stretch", wrap: true })
  assert.equal(col.detail.layout.autoLayout?.mode, "VERTICAL")
  assert.equal(col.detail.layout.autoLayout?.justifyContent, "flex-end")
  assert.equal(col.detail.layout.autoLayout?.alignItems, "stretch")
  assert.equal(col.detail.layout.autoLayout?.wrap, "wrap")
  const grid = mk({ direction: "grid", column_gap: 8 })
  assert.equal(grid.type, "FRAME")
  assert.equal(grid.detail.layout.autoLayout?.mode, "GRID")
  assert.equal(grid.detail.layout.autoLayout?.gap, "8px")
})

test("component", () => {
  const b = find(latest.layers, "l_button").detail
  assert.deepEqual(b.component, { kind: "INSTANCE", name: "Button/Primary" })
  assert.equal(find(latest.layers, "l_card").detail.component, undefined)
})

test("code is present and deterministic", () => {
  const again = mapProject(fixture)
  assert.deepEqual(again, mapped)
  const code = find(latest.layers, "l_title").detail.code
  assert.ok(code.css && code.tailwind && code.react)
})

test("never throws on sparse data", () => {
  const sparse = { id: "v", image_url: "u", width: 1, height: 1, layers: [{ id: "x", type: "group" }, { id: "y", type: "text", rect: {} }] } as unknown as ZScreenVersion
  const f = mapScreenVersion(sparse, "S")
  assert.equal(f.layers.length, 2)
  assert.equal(f.layers[0].width, 0)
})
