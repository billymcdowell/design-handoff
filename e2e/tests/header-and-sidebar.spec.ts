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

  test("Copy MCP config copies a ready config signed in as you", async ({ page, context, baseURL, designer, signIn }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"])
    await signIn(designer)
    await page.goto("/projects")

    await page.getByRole("button", { name: "Copy MCP config" }).click()
    await expect(page.getByText("MCP config copied")).toBeVisible()
    await expect(page.getByText(/The token expires \w{3} \d{1,2}\./)).toBeVisible()

    const config = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()))
    const { env } = config.mcpServers["design-handoff"]
    expect(env.DESIGN_HANDOFF_URL).toBe(new URL(baseURL!).origin)
    const token = await page.evaluate(() => JSON.parse(localStorage.getItem("pocketbase_auth")!).token)
    expect(env.DESIGN_HANDOFF_TOKEN).toBe(token)

    // The copied token is one the MCP server can use.
    const res = await fetch(`${env.DESIGN_HANDOFF_URL}/api/collections/projects/records?perPage=1`, {
      headers: { Authorization: env.DESIGN_HANDOFF_TOKEN },
    })
    expect(res.status).toBe(200)
  })
})
