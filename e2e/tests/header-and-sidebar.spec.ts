import { expect, test, unique } from "../support/fixtures"

test.describe("header and sidebar", () => {
  test("the Search button opens the palette, which lists each screen once", async ({ page, api, designer, signIn }) => {
    const project = await api.createProject(designer, unique("Banking app"))
    const screen = unique("Onboarding")
    await api.publishFrame(designer, project, screen)
    await api.publishFrame(designer, project, screen)
    const latest = await api.publishFrame(designer, project, screen)
    await signIn(designer)
    await page.goto("/projects")

    const search = page.getByRole("button", { name: /^Search/ })
    await expect(search).toContainText(/⌘K|Ctrl K/)
    await search.click()
    const palette = page.getByRole("dialog")
    await palette.getByPlaceholder("Search projects and frames…").fill(screen)

    // Three versions, one result: the latest, named with its project.
    const results = palette.getByRole("option")
    await expect(results).toHaveCount(1)
    await expect(results).toContainText(screen)
    await expect(results).toContainText(project.name as string)
    await results.click()
    await expect(page).toHaveURL(`/frame/${latest.id}?projectId=${project.id}`)
  })

  test("Connect an AI assistant creates and copies a working MCP config", async ({ page, context, baseURL, designer, signIn }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"])
    await signIn(designer)
    await page.goto("/projects")

    await page.getByRole("button", { name: "Connect an AI assistant" }).click()
    const dialog = page.getByRole("dialog")
    await dialog.getByRole("button", { name: "Create MCP config" }).click()
    const field = dialog.getByRole("textbox", { name: "MCP config" })
    await expect(field).toBeVisible()
    await expect(dialog.getByText(/token works until \w{3} \d{1,2}, \d{4}\./)).toBeVisible()

    const shown = await field.inputValue()
    await dialog.getByRole("button", { name: "Copy", exact: true }).click()
    await expect(page.getByText("MCP config copied").first()).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shown)

    const config = JSON.parse(shown)
    const { env } = config.mcpServers["design-handoff"]
    expect(env.DESIGN_HANDOFF_URL).toBe(new URL(baseURL!).origin)
    // A token of its own, not this browser's session.
    const session = await page.evaluate(() => JSON.parse(localStorage.getItem("pocketbase_auth")!).token)
    expect(env.DESIGN_HANDOFF_TOKEN).not.toBe(session)

    // The token is one the MCP server can use.
    const res = await fetch(`${env.DESIGN_HANDOFF_URL}/api/collections/projects/records?perPage=1`, {
      headers: { Authorization: env.DESIGN_HANDOFF_TOKEN },
    })
    expect(res.status).toBe(200)
  })
})
