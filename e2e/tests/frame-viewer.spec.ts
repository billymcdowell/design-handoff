import { expect, framePan, test, zoomPercent, type Rec } from "../support/fixtures"

const viewerUrl = (frame: Rec, project: Rec) => `/frame/${frame.id}?projectId=${project.id}`

/** Waits for the viewer to fit the frame, which happens once the canvas has a size. */
async function fittedZoom(page: import("@playwright/test").Page) {
  await expect.poll(() => zoomPercent(page)).toBeLessThan(100)
  return zoomPercent(page)
}

test.describe("frame viewer", () => {
  test("steps through the project's screens with the buttons and ← / →", async ({ page, api, designer, signIn }) => {
    const project = await api.createProject(designer)
    const onboarding = await api.createSection(designer, project, "Onboarding", 0)
    const checkout = await api.createSection(designer, project, "Checkout", 1)
    // Published out of order: the viewer follows the project page, not publish order.
    const settings = await api.publishFrame(designer, project, "Settings")
    const cart = await api.publishFrame(designer, project, "Cart", { section: checkout.id })
    const welcome = await api.publishFrame(designer, project, "Welcome", { section: onboarding.id })
    await signIn(designer)
    await page.goto(viewerUrl(cart, project))

    await expect(page.getByText("2 / 3", { exact: true })).toBeVisible()
    await page.getByRole("button", { name: "Next screen" }).click()
    await expect(page).toHaveURL(viewerUrl(settings, project))
    await expect(page.getByText("3 / 3", { exact: true })).toBeVisible()
    await expect(page.getByRole("button", { name: "Next screen" })).toBeDisabled()

    await page.keyboard.press("ArrowLeft")
    await expect(page).toHaveURL(viewerUrl(cart, project))
    await expect(page.getByText("2 / 3", { exact: true })).toBeVisible()
    await page.keyboard.press("ArrowLeft")
    await expect(page).toHaveURL(viewerUrl(welcome, project))
    await expect(page.getByText("1 / 3", { exact: true })).toBeVisible()
    await expect(page.getByRole("button", { name: "Previous screen" })).toBeDisabled()

    // Arrow keys in a text field move the caret, not the screen.
    const filter = page.getByPlaceholder("Filter layers…")
    await filter.fill("abc")
    await filter.press("ArrowRight")
    await filter.press("ArrowLeft")
    await expect(page).toHaveURL(viewerUrl(welcome, project))
  })

  test("a frame link without ?projectId still finds its project", async ({ page, api, designer, signIn }) => {
    const project = await api.createProject(designer)
    const first = await api.createSection(designer, project, "First", 0)
    const second = await api.createSection(designer, project, "Second", 1)
    const a = await api.publishFrame(designer, project, "Screen A", { section: first.id })
    const b = await api.publishFrame(designer, project, "Screen B", { section: second.id })
    await api.publishFrame(designer, project, "Screen A", { section: first.id })
    await signIn(designer)
    await page.goto(`/frame/${a.id}`)

    await expect(page.getByRole("button", { name: "Versions (2)" })).toBeVisible()
    await expect(page.getByText("1 / 2", { exact: true })).toBeVisible()
    await page.getByRole("button", { name: "Next screen" }).click()
    await expect(page).toHaveURL(viewerUrl(b, project))
  })

  test("zooms with Figma's keys and the zoom readout", async ({ page, api, designer, signIn }) => {
    const project = await api.createProject(designer)
    const frame = await api.publishFrame(designer, project, "Feed", { width: 400, height: 3000 })
    await signIn(designer)
    await page.goto(viewerUrl(frame, project))
    const fit = await fittedZoom(page)

    await page.keyboard.press("Shift+Digit0")
    await expect.poll(() => zoomPercent(page)).toBe(100)
    await page.keyboard.press("Equal")
    await expect.poll(() => zoomPercent(page)).toBe(105)
    await page.keyboard.press("Minus")
    await page.keyboard.press("Minus")
    await expect.poll(() => zoomPercent(page)).toBe(95)
    await page.keyboard.press("Shift+Digit1")
    await expect.poll(() => zoomPercent(page)).toBe(fit)

    await page.keyboard.press("Shift+Digit0")
    await expect.poll(() => zoomPercent(page)).toBe(100)
    await page.getByRole("button", { name: /^Zoom \d+%, zoom to fit$/ }).click()
    await expect.poll(() => zoomPercent(page)).toBe(fit)
  })

  test("pinch or Ctrl+scroll zooms the design around the pointer", async ({ page, api, designer, signIn }) => {
    const project = await api.createProject(designer)
    // Big enough to overflow the canvas both ways once zoomed. (An axis that
    // still fits stays centred instead of following the pointer.)
    const frame = await api.publishFrame(designer, project, "Checkout", { width: 1200, height: 1600 })
    await signIn(designer)
    await page.goto(viewerUrl(frame, project))
    const before = await fittedZoom(page)

    const image = page.locator("[data-frame-transform] img")
    const box = (await image.boundingBox())!
    const pointer = { x: box.x + box.width * 0.25, y: box.y + box.height * 0.4 }
    await page.mouse.move(pointer.x, pointer.y)
    await page.keyboard.down("Control")
    await page.mouse.wheel(0, -600)
    await page.keyboard.up("Control")

    await expect.poll(() => zoomPercent(page)).toBeGreaterThan(before)
    const zoomed = (await image.boundingBox())!
    // The same spot of the design stays under the pointer.
    expect((pointer.x - zoomed.x) / zoomed.width).toBeCloseTo(0.25, 2)
    expect((pointer.y - zoomed.y) / zoomed.height).toBeCloseTo(0.4, 2)
    // The page itself didn't zoom.
    expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1)
  })

  test("a tall frame can be scrolled before it reaches 100%", async ({ page, api, designer, signIn }) => {
    const project = await api.createProject(designer)
    const frame = await api.publishFrame(designer, project, "Article", { width: 400, height: 4000 })
    await signIn(designer)
    await page.goto(viewerUrl(frame, project))
    await fittedZoom(page)

    // Zoom in until the frame is taller than the canvas, still below 100%.
    for (let i = 0; i < 6; i++) await page.keyboard.press("Equal")
    expect(await zoomPercent(page)).toBeLessThan(100)
    const start = await framePan(page)

    const canvas = (await page.locator("[data-frame-transform]").boundingBox())!
    await page.mouse.move(canvas.x + canvas.width / 2, 400)
    await page.mouse.wheel(0, 300)
    await expect.poll(async () => (await framePan(page)).y).toBeLessThan(start.y)
  })

  test("the inspector keeps its tab between layers, and Esc clears the selection", async ({ page, api, designer, signIn }) => {
    const project = await api.createProject(designer)
    const frame = await api.publishFrame(designer, project, "Profile", { width: 400, height: 800 })
    await api.addLayer(designer, frame, { name: "Avatar", x: 20, y: 20, width: 120, height: 120, sort_order: 0 }, {
      styles: { backgroundColor: "#2563EB", borderRadius: 60 },
    })
    await api.addLayer(designer, frame, { name: "Save button", x: 20, y: 700, width: 360, height: 60, sort_order: 1 }, {
      styles: { backgroundColor: "#111827", borderRadius: 8 },
    })
    await signIn(designer)
    await page.goto(viewerUrl(frame, project))
    await fittedZoom(page)

    const overlays = page.locator("[data-layer-overlay]")
    await expect(overlays).toHaveCount(2)
    await overlays.nth(0).click()
    await expect(page.getByText("Avatar", { exact: true })).toBeVisible()
    await page.getByRole("tab", { name: "Style" }).click()

    await overlays.nth(1).click()
    await expect(page.getByText("Save button", { exact: true })).toBeVisible()
    await expect(page.getByRole("tab", { name: "Style" })).toHaveAttribute("aria-selected", "true")

    const clear = page.getByRole("button", { name: "Clear selection" })
    await expect(clear).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(clear).toBeHidden()
    await expect(page.getByText("Save button", { exact: true })).toBeHidden()
  })

  test("the newest publish is Latest, and deleting a version stays on the screen", async ({ page, api, designer, signIn }) => {
    const project = await api.createProject(designer)
    const v1 = await api.publishFrame(designer, project, "Account")
    const v2 = await api.publishFrame(designer, project, "Account")
    const v3 = await api.publishFrame(designer, project, "Account")
    // Moving v1 to a section makes it the most recently updated version.
    const archive = await api.createSection(designer, project, "Archive", 0)
    await api.update(designer, "frames", v1.id, { section: archive.id })
    await signIn(designer)
    await page.goto(viewerUrl(v3, project))

    await expect(page.getByRole("button", { name: "Versions (3)" })).toBeVisible()
    await expect(page.getByText("You're viewing an older version")).toBeHidden()
    await page.getByRole("button", { name: "Versions (3)" }).click()
    const history = page.locator("aside").filter({ hasText: "Version History" })
    const deleteButtons = history.getByRole("button", { name: "Delete version" })
    await expect(deleteButtons).toHaveCount(3)

    // Marks this page load so a full reload would be noticed.
    await page.evaluate(() => ((window as unknown as { sameLoad: boolean }).sameLoad = true))

    // Deleting the version being viewed opens the newest one left.
    await deleteButtons.nth(0).click()
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click()
    await expect(page).toHaveURL(viewerUrl(v2, project))
    await expect(page.getByRole("button", { name: "Versions (2)" })).toBeVisible()

    // Deleting another version refreshes the history in place.
    if (!(await history.isVisible())) await page.getByRole("button", { name: "Versions (2)" }).click()
    await expect(deleteButtons).toHaveCount(2)
    await deleteButtons.nth(1).click()
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click()
    await expect(page.getByRole("button", { name: /^Versions/ })).toBeHidden()
    await expect(page).toHaveURL(viewerUrl(v2, project))
    expect(await page.evaluate(() => (window as unknown as { sameLoad?: boolean }).sameLoad)).toBe(true)

    await page.getByRole("button", { name: "Close version history" }).click()
    await expect(history).toBeHidden()
  })

  test("a screen with 150 layers keeps its padding overlays and components", async ({ page, api, designer, signIn }) => {
    const project = await api.createProject(designer)
    const frame = await api.publishFrame(designer, project, "Dashboard", { width: 400, height: 1500 })
    const LAYERS = 150
    for (let i = 0; i < LAYERS; i++) {
      const last = i === LAYERS - 1
      await api.addLayer(
        designer,
        frame,
        { name: last ? "Primary button" : `Row ${i}`, x: 0, y: i * 10, width: 400, height: 10, sort_order: i },
        {
          layout: { padding: { top: 2, right: 16, bottom: 2, left: 16 } },
          ...(last && { component: { kind: "INSTANCE", name: "Button", mainComponentName: "Button" } }),
        },
      )
    }
    const statuses: number[] = []
    page.on("response", (r) => {
      if (r.url().includes("/api/collections/layer_details/records")) statuses.push(r.status())
    })
    await signIn(designer)
    await page.goto(viewerUrl(frame, project))

    await expect(page.getByText(`${LAYERS} / ${LAYERS} layers`)).toBeVisible()
    await expect(page.getByRole("tab", { name: /Components\s*1/ })).toBeVisible()
    expect(statuses.length).toBeGreaterThan(0)
    expect(statuses.every((s) => s === 200)).toBe(true)

    // Hovering a layer shows its padding.
    await page.locator("[data-layer-overlay]").nth(10).hover()
    await expect(page.locator("[data-frame-transform] > div.pointer-events-none > div")).toHaveCount(4)
  })

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

    test("the header fits, with named icon buttons", async ({ page, api, designer, signIn }) => {
      const project = await api.createProject(designer)
      const name = "Order confirmation with a long screen name"
      await api.publishFrame(designer, project, name)
      const latest = await api.publishFrame(designer, project, name)
      await signIn(designer)
      await page.goto(viewerUrl(latest, project))

      await expect(page.getByRole("button", { name: "Share" })).toBeVisible()
      await expect(page.getByRole("button", { name: "Feedback" })).toBeVisible()
      await expect(page.getByRole("button", { name: "Versions (2)" })).toBeVisible()
      await expect(page.getByText(name)).toBeVisible()
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow).toBeLessThanOrEqual(0)
    })
  })
})
