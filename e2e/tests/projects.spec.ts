import { pngSize } from "../../backend/tests/png.mjs"
import { expect, test, unique } from "../support/fixtures"

test.describe("projects", () => {
  test("cards use the newest screen as the cover and count screens, not versions", async ({ page, api, designer, signIn }) => {
    const project = await api.createProject(designer, unique("Marketing site"))
    await api.publishFrame(designer, project, "Home")
    await api.publishFrame(designer, project, "Home")
    const newest = await api.publishFrame(designer, project, "Pricing")
    const single = await api.createProject(designer, unique("Landing page"))
    await api.publishFrame(designer, single, "Hero")
    await signIn(designer)
    await page.goto("/projects")

    const cover = page.getByRole("img", { name: project.name as string })
    await expect(cover).toHaveAttribute("src", new RegExp(`/${newest.id}/[^/?]+\\?thumb=800x0$`))
    await expect(cover).toHaveAttribute("loading", "lazy")
    await expect(cover).toHaveCSS("object-position", "50% 0%")

    const count = (name: unknown) =>
      page
        .locator('[data-slot="card"]')
        .filter({ hasText: name as string })
        .locator('[data-slot="card-footer"] span')
        .first()
    await expect(count(project.name)).toHaveText("2 frames")
    await expect(count(single.name)).toHaveText("1 frame")
  })

  test("a project's frame cards load an 800px preview, cropped from the top", async ({ page, request, api, designer, signIn }) => {
    const project = await api.createProject(designer)
    await api.publishFrame(designer, project, "Long page", { width: 1600, height: 2400 })
    await signIn(designer)
    await page.goto(`/projects/${project.id}`)

    const preview = page.getByRole("img", { name: "Long page" })
    await expect(preview).toHaveAttribute("loading", "lazy")
    await expect(preview).toHaveCSS("object-position", "50% 0%")
    const src = await preview.getAttribute("src")
    expect(src).toMatch(/\?thumb=800x0$/)
    const image = await request.get(src!)
    expect(pngSize(await image.body())).toEqual({ width: 800, height: 1200 })
  })
})
