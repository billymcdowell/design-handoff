import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import http from "node:http"
import { after, before, describe, test } from "node:test"
import { PNG, startServer } from "./helpers.mjs"

let server
let adminToken
let designer
let otherDesigner
let dev
let receiver

/** Records every POST it gets. Each webhook in these tests uses its own path. */
function startReceiver() {
  const requests = []
  const statusByPath = {}
  const srv = http.createServer((req, res) => {
    let body = ""
    req.setEncoding("utf8")
    req.on("data", (chunk) => (body += chunk))
    req.on("end", () => {
      requests.push({ path: req.url, headers: req.headers, body, json: JSON.parse(body) })
      const status = statusByPath[req.url] ?? 200
      res.writeHead(status, { "content-type": "text/plain" })
      res.end(status < 300 ? "ok" : "endpoint is down")
    })
  })
  return new Promise((resolve) => {
    srv.listen(0, "127.0.0.1", () => {
      resolve({
        url: `http://127.0.0.1:${srv.address().port}`,
        requests,
        statusByPath,
        events: (path, type) =>
          requests.filter((r) => r.path === path && (!type || r.json.type === type)),
        close: () => new Promise((r) => srv.close(r)),
      })
    })
  })
}

/** Starts the delivery worker now instead of at the next minute. A no-op while one is running. */
async function kickWorker() {
  const res = await server.api("/api/crons/webhooks_worker", { method: "POST", token: adminToken })
  assert.equal(res.status, 204)
}

async function waitFor(check, message, timeout = 10000) {
  await kickWorker()
  const deadline = Date.now() + timeout
  for (;;) {
    const value = check()
    if (value) return value
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${message}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

function waitForEvent(path, type, match = () => true) {
  return waitFor(
    () => receiver.events(path, type).find((r) => match(r.json)),
    `${type} at ${path}`,
  )
}

/** Checks the request against the Standard Webhooks spec (standardwebhooks.com). */
function assertSigned(request, secret) {
  const id = request.headers["webhook-id"]
  const timestamp = request.headers["webhook-timestamp"]
  assert.match(id, /^[a-z0-9]{15}$/)
  assert.ok(Math.abs(Date.now() / 1000 - Number(timestamp)) < 60, "timestamp is current")
  const key = Buffer.from(secret.slice("whsec_".length), "base64")
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${request.body}`).digest("base64")
  assert.ok(request.headers["webhook-signature"].split(" ").includes(`v1,${expected}`), "signature matches")
}

async function createWebhook(user, path, fields) {
  const res = await server.api("/api/collections/webhooks/records", {
    method: "POST",
    token: user.token,
    json: { owner: user.record.id, name: path, url: receiver.url + path, ...fields },
  })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  return res.body
}

async function createRecord(collection, json, token = designer.token) {
  const res = await server.api(`/api/collections/${collection}/records`, { method: "POST", token, json })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  return res.body
}

async function createFrame(project, name, extra = {}) {
  const form = new FormData()
  form.set("project", project.id)
  form.set("name", name)
  for (const [key, value] of Object.entries(extra)) form.set(key, value)
  form.set("image", new Blob([PNG], { type: "image/png" }), "frame.png")
  const res = await server.api("/api/collections/frames/records", { method: "POST", token: designer.token, body: form })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  return res.body
}

before(async () => {
  receiver = await startReceiver()
  server = await startServer()
  await server.setRateLimits(false)
  adminToken = await server.adminToken()
  designer = await server.createUser("designer@example.com", "designer", { name: "Dana Designer" })
  otherDesigner = await server.createUser("other@example.com", "designer")
  dev = await server.createUser("dev@example.com", "developer")
})
after(async () => {
  await server?.stop()
  await receiver?.close()
})

describe("managing webhooks", () => {
  test("designers create webhooks and the server generates the secret", async () => {
    const hook = await createWebhook(designer, "/manage", { all_events: true, secret: "whsec_mine" })
    assert.match(hook.secret, /^whsec_[A-Za-z0-9+/]+=*$/)
    assert.notEqual(hook.secret, "whsec_mine")
    assert.equal(Buffer.from(hook.secret.slice(6), "base64").length, 32)
    assert.equal(hook.paused, false)
  })

  test("developers can't create webhooks", async () => {
    const res = await server.api("/api/collections/webhooks/records", {
      method: "POST",
      token: dev.token,
      json: { owner: dev.record.id, name: "dev", url: receiver.url, all_events: true },
    })
    assert.notEqual(res.status, 200)
  })

  test("the URL and the event list are checked", async () => {
    const attempts = [
      [{ url: "ftp://example.com", all_events: true }, "url", "invalid_url"],
      [{ url: receiver.url, events: ["frame.published"] }, "events", "unknown_event"],
      [{ url: receiver.url, events: ["feedback.created"] }, "events", "admin_only_event"],
      [{ url: receiver.url, events: [] }, "events", "no_events"],
    ]
    for (const [fields, field, code] of attempts) {
      const res = await server.api("/api/collections/webhooks/records", {
        method: "POST",
        token: designer.token,
        json: { owner: designer.record.id, name: "bad", ...fields },
      })
      assert.equal(res.status, 400, JSON.stringify(fields))
      assert.equal(res.body.data[field]?.code, code, JSON.stringify(res.body))
    }
  })

  test("events are de-duplicated and kept in catalog order", async () => {
    const hook = await createWebhook(designer, "/order", {
      events: ["frame.deleted", "project.created", "frame.deleted"],
    })
    assert.deepEqual(hook.events, ["project.created", "frame.deleted"])
  })

  test("only the owner can see, test or change a webhook", async () => {
    const hook = await createWebhook(designer, "/private", { all_events: true })
    const list = await server.api("/api/collections/webhooks/records", { token: otherDesigner.token })
    assert.equal(list.body.totalItems, 0)
    const view = await server.api(`/api/collections/webhooks/records/${hook.id}`, { token: otherDesigner.token })
    assert.equal(view.status, 404)
    for (const action of ["test", "rotate-secret"]) {
      const res = await server.api(`/api/webhooks/${hook.id}/${action}`, { method: "POST", token: otherDesigner.token })
      assert.equal(res.status, 404, action)
    }
    const deliveries = await server.api("/api/collections/webhook_deliveries/records", { token: dev.token })
    assert.equal(deliveries.body.totalItems, 0)
  })

  test("the secret can only be replaced by rotating it", async () => {
    const hook = await createWebhook(designer, "/rotate", { all_events: true })
    const patch = await server.api(`/api/collections/webhooks/records/${hook.id}`, {
      method: "PATCH",
      token: designer.token,
      json: { secret: "whsec_mine" },
    })
    assert.equal(patch.status, 400)
    assert.equal(patch.body.data.secret?.code, "read_only")

    // Saving the unchanged secret, as PocketBase Admin does, is fine.
    const same = await server.api(`/api/collections/webhooks/records/${hook.id}`, {
      method: "PATCH",
      token: designer.token,
      json: { name: "renamed", secret: hook.secret },
    })
    assert.equal(same.status, 200, JSON.stringify(same.body))

    const rotated = await server.api(`/api/webhooks/${hook.id}/rotate-secret`, { method: "POST", token: designer.token })
    assert.equal(rotated.status, 200)
    assert.match(rotated.body.secret, /^whsec_/)
    assert.notEqual(rotated.body.secret, hook.secret)
  })

  test("the catalog lists every event", async () => {
    const res = await server.api("/api/webhooks/catalog", { token: dev.token })
    assert.equal(res.status, 200)
    const types = res.body.events.map((e) => e.type)
    assert.ok(types.includes("frame.created"))
    assert.ok(res.body.events.find((e) => e.type === "user.created").adminOnly)
    assert.equal(res.body.maxAttempts, 8)
  })
})

describe("delivering events", () => {
  let all
  let framesOnly

  before(async () => {
    all = await createWebhook(designer, "/all", { all_events: true })
    framesOnly = await createWebhook(designer, "/frames", { events: ["frame.created"] })
  })

  test("a publish and a delete send signed events with context", async () => {
    const project = await createRecord("projects", { owner: designer.record.id, name: "Checkout" })
    const section = await createRecord("sections", { project: project.id, name: "Payment" })
    const frame = await createFrame(project, "Card form", { section: section.id })

    const created = await waitForEvent("/all", "frame.created", (p) => p.data.record.id === frame.id)
    assertSigned(created, all.secret)
    const { data } = created.json
    assert.equal(data.collection, "frames")
    assert.equal(data.action, "created")
    assert.equal(data.record.name, "Card form")
    assert.deepEqual(data.project, { id: project.id, name: "Checkout" })
    assert.deepEqual(data.section, { id: section.id, name: "Payment" })
    assert.deepEqual(data.actor, { type: "user", id: designer.record.id, name: "Dana Designer" })
    assert.equal(data.links.app, `http://localhost:8090/frame/${frame.id}?projectId=${project.id}`)
    const imagePath = new URL(data.links.files.image).pathname
    assert.equal((await fetch(server.url + imagePath)).status, 200)

    // The frames-only webhook gets this event, with its own delivery id and signature.
    const filtered = await waitForEvent("/frames", "frame.created", (p) => p.data.record.id === frame.id)
    assertSigned(filtered, framesOnly.secret)
    assert.notEqual(filtered.headers["webhook-id"], created.headers["webhook-id"])

    // Moving the frame out of its section reports the change.
    await server.api(`/api/collections/frames/records/${frame.id}`, {
      method: "PATCH",
      token: designer.token,
      json: { section: "" },
    })
    const updated = await waitForEvent("/all", "frame.updated", (p) => p.data.record.id === frame.id)
    assert.deepEqual(updated.json.data.changed_fields, ["section"])
    assert.deepEqual(updated.json.data.previous, { section: section.id })

    // Deleting the project also deletes its frames and sections.
    await server.api(`/api/collections/projects/records/${project.id}`, { method: "DELETE", token: designer.token })
    const deleted = await waitForEvent("/all", "project.deleted", (p) => p.data.record.id === project.id)
    assert.equal(deleted.json.data.record.name, "Checkout")
    assert.deepEqual(deleted.json.data.links, { app: null, api: null, files: {} })
    assert.equal(deleted.json.data.actor.id, designer.record.id)
    const cascaded = await waitForEvent("/all", "frame.deleted", (p) => p.data.record.id === frame.id)
    assert.deepEqual(cascaded.json.data.project, { id: project.id, name: "Checkout" })
    assert.equal(cascaded.json.data.actor, null)
    await waitForEvent("/all", "section.deleted", (p) => p.data.record.id === section.id)

    assert.deepEqual(
      receiver.events("/frames").map((r) => r.json.type),
      ["frame.created"],
      "the frames-only webhook got nothing else",
    )
  })

  test("a new screen updates the project's frame count; a new version doesn't", async () => {
    const project = await createRecord("projects", { owner: designer.record.id, name: "Counted" })
    const isProject = (p) => p.data.record.id === project.id

    await createFrame(project, "Welcome")
    const counted = await waitForEvent("/all", "project.updated", isProject)
    assert.deepEqual(counted.json.data.changed_fields, ["frame_count"])
    assert.deepEqual(counted.json.data.previous, { frame_count: 0 })
    assert.equal(counted.json.data.record.frame_count, 1)

    // A second version of the same screen leaves the count at 1. Its
    // frame.created event arriving shows the worker has caught up.
    const v2 = await createFrame(project, "Welcome")
    await waitForEvent("/all", "frame.created", (p) => p.data.record.id === v2.id)
    assert.equal(receiver.events("/all", "project.updated").filter((r) => isProject(r.json)).length, 1)
  })

  test("saving a record without changing it sends nothing", async () => {
    const project = await createRecord("projects", { owner: designer.record.id, name: "Same" })
    await waitForEvent("/all", "project.created", (p) => p.data.record.id === project.id)
    const patch = (json) =>
      server.api(`/api/collections/projects/records/${project.id}`, { method: "PATCH", token: designer.token, json })
    await patch({ name: "Same" })
    await patch({ name: "Renamed" })
    const renamed = await waitForEvent("/all", "project.updated", (p) => p.data.record.id === project.id)
    assert.deepEqual(renamed.json.data.changed_fields, ["name"])
    assert.deepEqual(renamed.json.data.previous, { name: "Same" })
    const updates = receiver.events("/all", "project.updated").filter((r) => r.json.data.record.id === project.id)
    assert.equal(updates.length, 1)
  })

  test("a failed batch sends nothing; a successful one sends after it commits", async () => {
    const project = await createRecord("projects", { owner: designer.record.id, name: "Batch" })
    const batch = (names) =>
      server.api("/api/batch", {
        method: "POST",
        token: designer.token,
        json: {
          requests: names.map((name) => ({
            method: "POST",
            url: "/api/collections/frames/records",
            body: { project: project.id, name },
          })),
        },
      })
    const failed = await batch(["Rolled back", ""])
    assert.notEqual(failed.status, 200)
    const ok = await batch(["Batched"])
    assert.equal(ok.status, 200, JSON.stringify(ok.body))

    await waitForEvent("/all", "frame.created", (p) => p.data.record.name === "Batched")
    const rolledBack = receiver.events("/all", "frame.created").filter((r) => r.json.data.record.name === "Rolled back")
    assert.equal(rolledBack.length, 0)
  })

  test("foundations syncs include what changed, not the whole catalog", async () => {
    const history = (id) => ({ id, at: new Date().toISOString(), fileKey: "f1", fileName: "Tokens", summary: { kind: "diff", added: [], removed: [], changed: [] } })
    const record = await createRecord("foundations", {
      slug: "default",
      data: { version: 2, sources: {}, catalog: {}, history: [history("h1")] },
    })
    const created = await waitForEvent("/all", "foundations.created")
    assert.equal(created.json.data.record.data, undefined)
    assert.equal(created.json.data.summary.id, "h1")

    await server.api(`/api/collections/foundations/records/${record.id}`, {
      method: "PATCH",
      token: designer.token,
      json: { data: { version: 2, sources: {}, catalog: {}, history: [history("h1"), history("h2")] } },
    })
    const updated = await waitForEvent("/all", "foundations.updated")
    assert.deepEqual(updated.json.data.changed_fields, ["data"])
    assert.deepEqual(updated.json.data.previous, {})
    assert.equal(updated.json.data.summary.id, "h2")
  })

  test("paused webhooks get nothing", async () => {
    const paused = await createWebhook(designer, "/paused", { all_events: true, paused: true })
    const project = await createRecord("projects", { owner: designer.record.id, name: "Quiet" })
    await waitForEvent("/all", "project.created", (p) => p.data.record.id === project.id)
    assert.equal(receiver.events("/paused").length, 0)
    assert.equal(paused.paused, true)
  })
})

describe("who receives what", () => {
  before(async () => {
    // A webhook with no owner, which only an admin can create, receives everything.
    const res = await server.api("/api/collections/webhooks/records", {
      method: "POST",
      token: adminToken,
      json: { name: "admin", url: receiver.url + "/admin", all_events: true },
    })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    await createWebhook(otherDesigner, "/designer", { all_events: true })
  })

  test("feedback and account events only go to admin webhooks", async () => {
    await createRecord("feedback", { author: dev.record.id, type: "idea", message: "Dark mode" }, dev.token)
    const feedback = await waitForEvent("/admin", "feedback.created")
    assert.equal(feedback.json.data.record.message, "Dark mode")

    const user = await server.createUser("new@example.com", "developer")
    const created = await waitForEvent("/admin", "user.created", (p) => p.data.record.id === user.record.id)
    assert.equal(created.json.data.record.email, "new@example.com")
    assert.equal(created.json.data.record.password, undefined)
    assert.equal(created.json.data.record.tokenKey, undefined)
    assert.equal(created.json.data.actor.type, "admin")

    // Designers' webhooks get content events but never these.
    const project = await createRecord("projects", { owner: designer.record.id, name: "Shared" })
    await waitForEvent("/designer", "project.created", (p) => p.data.record.id === project.id)
    const types = receiver.events("/designer").map((r) => r.json.type)
    assert.ok(!types.some((t) => t.startsWith("feedback.") || t.startsWith("user.")), types.join(", "))
  })
})

describe("failures, retries and tests", () => {
  test("a failed delivery is retried later and can be resent now", async () => {
    receiver.statusByPath["/flaky"] = 500
    const hook = await createWebhook(designer, "/flaky", { events: ["project.created"] })
    await createRecord("projects", { owner: designer.record.id, name: "Flaky" })
    const first = await waitForEvent("/flaky", "project.created")

    const list = () =>
      server.api(`/api/collections/webhook_deliveries/records?filter=${encodeURIComponent(`webhook = "${hook.id}"`)}`, {
        token: designer.token,
      })
    let delivery = (await list()).body.items[0]
    assert.equal(delivery.status, "pending")
    assert.equal(delivery.attempts, 1)
    assert.equal(delivery.response_status, 500)
    assert.equal(delivery.response_body, "endpoint is down")
    const wait = new Date(delivery.next_attempt_at.replace(" ", "T")) - new Date(delivery.last_attempt_at.replace(" ", "T"))
    assert.ok(Math.abs(wait - 60000) < 1000, `retries after a minute, not ${wait}ms`)

    receiver.statusByPath["/flaky"] = 200
    const resent = await server.api(`/api/webhooks/deliveries/${delivery.id}/resend`, { method: "POST", token: designer.token })
    assert.equal(resent.status, 200, JSON.stringify(resent.body))
    assert.equal(resent.body.status, "succeeded")
    assert.equal(resent.body.attempts, 2)
    assert.equal(resent.body.next_attempt_at, "")

    const requests = receiver.events("/flaky")
    assert.equal(requests.length, 2)
    assert.equal(requests[1].headers["webhook-id"], first.headers["webhook-id"])
    assert.equal(requests[1].body, first.body)
    assertSigned(requests[1], hook.secret)
  })

  test("Send test reports the result straight away", async () => {
    const hook = await createWebhook(designer, "/test", { all_events: true })
    const res = await server.api(`/api/webhooks/${hook.id}/test`, { method: "POST", token: designer.token })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.equal(res.body.status, "succeeded")
    assert.equal(res.body.event, "webhook.test")
    const [request] = receiver.events("/test", "webhook.test")
    assertSigned(request, hook.secret)
    assert.equal(request.json.data.actor.id, designer.record.id)
    assert.equal(request.headers["webhook-id"], res.body.id)
  })

  test("an unreachable endpoint fails the test with the error", async () => {
    const res = await server.api("/api/collections/webhooks/records", {
      method: "POST",
      token: designer.token,
      json: { owner: designer.record.id, name: "nowhere", url: "http://127.0.0.1:1/hook", all_events: true },
    })
    const test = await server.api(`/api/webhooks/${res.body.id}/test`, { method: "POST", token: designer.token })
    assert.equal(test.body.status, "failed")
    assert.equal(test.body.response_status, 0)
    assert.match(test.body.error, /connection refused/)
  })
})
