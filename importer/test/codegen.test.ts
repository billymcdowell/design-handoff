import { test } from "node:test"
import assert from "node:assert/strict"
import { generateCode } from "../src/map/index.js"

test("text layer code", () => {
  const code = generateCode({
    name: "Page Title",
    type: "TEXT",
    detail: {
      layout: { position: { x: 16, y: 20 }, dimensions: { width: 200, height: 32 } },
      styles: { opacity: 1 },
      typography: {
        fontFamily: "Inter",
        fontSize: "24px",
        fontWeight: 700,
        lineHeight: "32px",
        letterSpacing: "0.5px",
        color: "rgba(17, 24, 39, 1)",
        textAlign: "left",
        textDecoration: "none",
        textTransform: "none",
        characters: "Hello <world>",
      },
    },
  })
  assert.equal(
    code.css,
    [
      ".page-title {",
      "  position: absolute;",
      "  left: 16px;",
      "  top: 20px;",
      "  width: 200px;",
      "  height: 32px;",
      "  font-family: Inter;",
      "  font-size: 24px;",
      "  font-weight: 700;",
      "  line-height: 32px;",
      "  letter-spacing: 0.5px;",
      "  color: rgba(17, 24, 39, 1);",
      "  text-align: left;",
      "}",
    ].join("\n"),
  )
  assert.equal(
    code.tailwind,
    "absolute left-[16px] top-[20px] w-[200px] h-[32px] font-sans text-[24px] font-bold leading-[32px] tracking-[0.5px] text-[rgba(17,_24,_39,_1)]",
  )
  assert.equal(
    code.react,
    `<p style={{ position: 'absolute', left: 16, top: 20, width: 200, height: 32, fontFamily: 'Inter', fontSize: '24px', fontWeight: 700, lineHeight: '32px', letterSpacing: '0.5px', color: 'rgba(17, 24, 39, 1)', textAlign: 'left' }}>{"Hello <world>"}</p>`,
  )
})

test("shape layer code", () => {
  const code = generateCode({
    name: "Card",
    type: "RECTANGLE",
    detail: {
      layout: {
        position: { x: 16, y: 120 },
        dimensions: { width: 343, height: 160 },
        padding: { top: 8, right: 8, bottom: 8, left: 8 },
      },
      styles: {
        backgroundColor: "rgba(243, 244, 246, 1)",
        borderRadius: "8px",
        borderWidth: "2px",
        borderColor: "rgba(0, 0, 0, 1)",
        boxShadow: "0px 4px 12px rgba(0, 0, 0, 0.25)",
        opacity: 0.5,
      },
      typography: null,
    },
  })
  assert.equal(
    code.css,
    [
      ".card {",
      "  position: absolute;",
      "  left: 16px;",
      "  top: 120px;",
      "  width: 343px;",
      "  height: 160px;",
      "  background-color: rgba(243, 244, 246, 1);",
      "  border-radius: 8px;",
      "  border-width: 2px;",
      "  border-style: solid;",
      "  border-color: rgba(0, 0, 0, 1);",
      "  box-shadow: 0px 4px 12px rgba(0, 0, 0, 0.25);",
      "  opacity: 0.5;",
      "  padding: 8px 8px 8px 8px;",
      "}",
    ].join("\n"),
  )
  assert.equal(
    code.tailwind,
    "absolute left-[16px] top-[120px] w-[343px] h-[160px] bg-[rgba(243,_244,_246,_1)] rounded-lg border-[2px] border-[rgba(0,_0,_0,_1)] shadow-[0px_4px_12px_rgba(0,_0,_0,_0.25)] opacity-[0.5] p-2",
  )
  assert.equal(
    code.react,
    `<div style={{ position: 'absolute', left: 16, top: 120, width: 343, height: 160, backgroundColor: 'rgba(243, 244, 246, 1)', borderRadius: '8px', borderWidth: 2, borderStyle: 'solid', borderColor: 'rgba(0, 0, 0, 1)', boxShadow: '0px 4px 12px rgba(0, 0, 0, 0.25)', opacity: 0.5, padding: '8px 8px 8px 8px' }} />`,
  )
})

test("auto layout container emits flex", () => {
  const code = generateCode({
    name: "Row",
    type: "FRAME",
    detail: {
      layout: {
        position: { x: 0, y: 0 },
        dimensions: { width: 100, height: 50 },
        autoLayout: { mode: "VERTICAL", direction: "column", gap: "8px", justifyContent: "center", alignItems: "flex-start", wrap: "nowrap", sizingVertical: "HUG" },
      },
      styles: {},
      typography: null,
    },
  })
  assert.match(code.css, /display: flex;\n  flex-direction: column;/)
  assert.match(code.css, /height: fit-content;/)
  assert.equal(code.tailwind, "absolute left-[0px] top-[0px] flex flex-col justify-center items-start gap-2 w-[100px] h-fit")
})
