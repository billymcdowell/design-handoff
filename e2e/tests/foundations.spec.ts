import { expect, test } from "../support/fixtures"

const SOURCE = { sourceFileKey: "ds", sourceFileName: "Design System" }
const MODES = [{ modeId: "m1", name: "Light" }]
const TOKENS = {
  "VariableID:1": {
    ...SOURCE,
    id: "VariableID:1",
    name: "color/primary",
    category: "color",
    origin: "variable",
    collectionName: "Colors",
    modes: MODES,
    valuesByMode: { m1: { kind: "color", hex: "#2563EB", css: "rgba(37, 99, 235, 1)" } },
  },
  "VariableID:2": {
    ...SOURCE,
    id: "VariableID:2",
    name: "Space/MD",
    category: "number",
    numberKind: "spacing",
    origin: "variable",
    collectionName: "Spacing",
    codeSyntax: { WEB: "var(--space-md-custom)" },
    modes: MODES,
    valuesByMode: { m1: { kind: "number", value: 16 } },
  },
  // An alias whose target wasn't synced: the CSS export leaves it out.
  "VariableID:3": {
    ...SOURCE,
    id: "VariableID:3",
    name: "color/orphan",
    category: "color",
    origin: "variable",
    collectionName: "Colors",
    modes: MODES,
    valuesByMode: { m1: { kind: "alias", aliasName: "color/missing" } },
  },
}

test.describe("foundations", () => {
  test.beforeAll(async ({ api, designer }) => {
    await api.create(designer, "foundations", {
      slug: "default",
      data: { version: 2, sources: { ds: { fileKey: "ds", fileName: "Design System", tokens: TOKENS } }, catalog: TOKENS, history: [] },
      variables_count: 3,
      styles_count: 0,
    })
  })

  test("a token shows the CSS variable the export defines, with a copy button", async ({ page, context, designer, signIn }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"])
    await signIn(designer)
    await page.goto("/foundations")

    await page.getByRole("button", { name: /color\/primary/ }).first().click()
    await expect(page.getByRole("heading", { name: "CSS variable" })).toBeVisible()
    await expect(page.getByText("var(--color-primary)", { exact: true })).toBeVisible()
    // Its name reads "Copy CSS variable", then "Copied CSS variable" for 2 seconds.
    const copy = page.getByRole("button", { name: /CSS variable$/ })
    await expect(copy).toHaveText("Copy CSS variable")
    await copy.click()
    await expect(copy).toHaveText("Copied CSS variable")
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("var(--color-primary)")

    // A Figma code syntax names the variable, as in the CSS export.
    await page.getByRole("button", { name: /Space\/MD/ }).first().click()
    await expect(page.getByText("var(--space-md-custom)", { exact: true })).toBeVisible()

    // Tokens the export leaves out show no variable.
    await page.getByRole("button", { name: /color\/orphan/ }).first().click()
    await expect(page.getByRole("heading", { name: "CSS variable" })).toBeHidden()
  })
})
