import { expect, test } from "../support/fixtures"

test.describe("serving the web app", () => {
  test("built assets are gzipped and cached for a year; pages always revalidate", async ({ request }) => {
    const index = await request.get("/", { headers: { "Accept-Encoding": "gzip" } })
    expect(index.status()).toBe(200)
    expect(index.headers()["content-type"]).toContain("text/html")
    expect(index.headers()["cache-control"]).toBe("no-cache")

    const script = (await index.text()).match(/\/assets\/[\w.-]+\.js/)![0]
    const asset = await request.get(script, { headers: { "Accept-Encoding": "gzip" } })
    expect(asset.status()).toBe(200)
    expect(asset.headers()["content-encoding"]).toBe("gzip")
    expect(asset.headers()["cache-control"]).toBe("public, max-age=31536000, immutable")

    // A client route refreshes into the app, which must not be cached as an asset.
    const route = await request.get("/projects/some-id")
    expect(route.status()).toBe(200)
    expect(route.headers()["content-type"]).toContain("text/html")
    expect(route.headers()["cache-control"]).toBe("no-cache")

    // A stale asset name from an old deploy isn't marked immutable either.
    const missing = await request.get("/assets/index-old.js")
    expect(missing.headers()["cache-control"]).toBe("no-cache")
  })

  test("the frame viewer's code loads only when a frame is opened", async ({ page, api, designer, signIn }) => {
    const project = await api.createProject(designer)
    const frame = await api.publishFrame(designer, project, "Home")
    await signIn(designer)

    const scripts: string[] = []
    page.on("request", (r) => {
      if (r.resourceType() === "script") scripts.push(new URL(r.url()).pathname)
    })
    await page.goto("/projects")
    await expect(page.getByRole("link", { name: project.name as string }).first()).toBeVisible()
    for (const chunk of ["frame-viewer", "foundations", "project-detail", "webhooks"]) {
      expect(scripts.filter((s) => s.includes(chunk)), `${chunk} on /projects`).toEqual([])
    }

    await page.goto(`/frame/${frame.id}?projectId=${project.id}`)
    await expect(page.getByRole("img", { name: "Home" })).toBeVisible()
    expect(scripts.some((s) => s.includes("frame-viewer"))).toBe(true)
  })
})
