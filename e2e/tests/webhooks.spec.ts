import http from "node:http"
import type { AddressInfo } from "node:net"
import { expect, test } from "../support/fixtures"

interface Received {
  path: string
  headers: http.IncomingHttpHeaders
  json: { type: string; data: Record<string, unknown> }
}

/** A local endpoint that records every webhook it gets. */
function startReceiver() {
  const received: Received[] = []
  const server = http.createServer((req, res) => {
    let body = ""
    req.setEncoding("utf8")
    req.on("data", (chunk) => (body += chunk))
    req.on("end", () => {
      received.push({ path: req.url!, headers: req.headers, json: JSON.parse(body) })
      res.writeHead(200, { "content-type": "text/plain" })
      res.end("ok")
    })
  })
  return new Promise<{ url: string; received: Received[]; close: () => Promise<void> }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        received,
        close: () => new Promise((r) => server.close(() => r())),
      })
    })
  })
}

test.describe("webhooks", () => {
  let receiver: Awaited<ReturnType<typeof startReceiver>>
  test.beforeAll(async () => {
    receiver = await startReceiver()
  })
  test.afterAll(async () => {
    await receiver?.close()
  })
  const typesAt = (path: string) => receiver.received.filter((r) => r.path === path).map((r) => r.json.type)

  test("developers don't get a Webhooks page", async ({ page, api, signIn }) => {
    const developer = await api.createUser("developer")
    await signIn(developer)
    await page.goto("/projects")
    await expect(page.getByRole("link", { name: "Projects" }).first()).toBeVisible()
    await expect(page.getByRole("link", { name: "Webhooks" })).toHaveCount(0)
  })

  test("a designer adds a webhook, sends a test and sees real events arrive", async ({ page, api, signIn }) => {
    const owner = await api.createUser("designer")
    await signIn(owner)
    await page.goto("/projects")
    await page.getByRole("link", { name: "Webhooks" }).click()
    await expect(page).toHaveURL("/webhooks")
    await expect(page.getByText("No webhooks yet")).toBeVisible()

    await page.getByRole("button", { name: "Add webhook" }).first().click()
    const dialog = page.getByRole("dialog")
    await dialog.getByLabel("Name").fill("Local receiver")
    await dialog.getByLabel("Endpoint URL").fill(`${receiver.url}/designer`)
    // Designers choose from content events only.
    await dialog.getByText("Choose events").click()
    await expect(dialog.getByRole("checkbox", { name: "frame.created" })).toBeVisible()
    await expect(dialog.getByRole("checkbox", { name: "user.created" })).toHaveCount(0)
    await expect(dialog.getByRole("checkbox", { name: "feedback.created" })).toHaveCount(0)
    await dialog.getByText("All events", { exact: true }).click()
    await dialog.getByRole("button", { name: "Add webhook" }).click()
    await expect(page).toHaveURL(/\/webhooks\/\w+$/)

    await page.getByRole("button", { name: "Send test event" }).click()
    await expect(page.getByRole("heading", { name: "Test event delivered" })).toBeVisible()
    await expect(page.getByText("Delivered", { exact: true })).toBeVisible()
    await expect.poll(() => typesAt("/designer")).toContain("webhook.test")
    const test = receiver.received.find((r) => r.path === "/designer")!
    expect(test.headers["webhook-id"]).toBeTruthy()
    expect(test.headers["webhook-signature"]).toMatch(/^v1,/)

    // A real change is delivered and logged.
    await api.createProject(owner, "Webhook project")
    await api.kickWebhookWorker()
    await expect.poll(() => typesAt("/designer"), { timeout: 15_000 }).toContain("project.created")
    await page.reload()
    await expect(page.getByText("project.created").first()).toBeVisible()
    await expect(page.getByText("webhook.test").first()).toBeVisible()
  })

  test("feedback sent from the app reaches an admin's webhook", async ({ page, api, signIn }) => {
    // Admins set these up in PocketBase Admin: a webhook with no owner.
    await api.request("/api/collections/webhooks/records", {
      method: "POST",
      token: api.adminToken,
      json: { name: "Admin", url: `${receiver.url}/admin`, all_events: true },
    })
    const developer = await api.createUser("developer")
    await signIn(developer)
    await page.goto("/projects")

    await page.getByRole("button", { name: "Send feedback" }).click()
    const dialog = page.getByRole("dialog")
    await dialog.getByLabel("Message").fill("Please add dark mode")
    await dialog.getByRole("button", { name: "Send", exact: true }).click()
    await expect(page.getByText("Thanks — feedback sent")).toBeVisible()

    await api.kickWebhookWorker()
    await expect.poll(() => typesAt("/admin"), { timeout: 15_000 }).toContain("feedback.created")
    const feedback = receiver.received.find((r) => r.path === "/admin" && r.json.type === "feedback.created")!
    expect((feedback.json.data.record as { message: string }).message).toBe("Please add dark mode")
  })
})
