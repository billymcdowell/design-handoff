import assert from "node:assert/strict"
import { after, before, describe, test } from "node:test"
import { PASSWORD, startServer } from "./helpers.mjs"

let server
let migratedSettings
before(async () => {
  server = await startServer()
  migratedSettings = (await server.api("/api/settings", { token: await server.adminToken() })).body
  await server.setRateLimits(false)
})
after(() => server?.stop())

describe("sign-up", () => {
  test("guests can't create users through the API", async () => {
    const res = await server.api("/api/collections/users/records", {
      method: "POST",
      json: { email: "guest@example.com", password: PASSWORD, passwordConfirm: PASSWORD, role: "designer" },
    })
    assert.notEqual(res.status, 200, JSON.stringify(res.body))
  })

  test("a signed-in developer can't create users or promote themselves", async () => {
    const dev = await server.createUser("dev-signup@example.com", "developer")
    const create = await server.api("/api/collections/users/records", {
      method: "POST",
      token: dev.token,
      json: { email: "other@example.com", password: PASSWORD, passwordConfirm: PASSWORD },
    })
    assert.notEqual(create.status, 200)
    const promote = await server.api(`/api/collections/users/records/${dev.record.id}`, {
      method: "PATCH",
      token: dev.token,
      json: { role: "designer" },
    })
    assert.notEqual(promote.status, 200)
  })

  test("a superuser can create a designer", async () => {
    const designer = await server.createUser("designer-signup@example.com", "designer")
    assert.equal(designer.record.role, "designer")
  })
})

describe("content rules", () => {
  test("developers read but can't write; designers write", async () => {
    const designer = await server.createUser("designer-rules@example.com", "designer")
    const dev = await server.createUser("dev-rules@example.com", "developer")

    const devCreate = await server.api("/api/collections/projects/records", {
      method: "POST",
      token: dev.token,
      json: { owner: dev.record.id, name: "Nope" },
    })
    assert.notEqual(devCreate.status, 200)

    const project = await server.api("/api/collections/projects/records", {
      method: "POST",
      token: designer.token,
      json: { owner: designer.record.id, name: "Rules" },
    })
    assert.equal(project.status, 200, JSON.stringify(project.body))

    const devView = await server.api(`/api/collections/projects/records/${project.body.id}`, { token: dev.token })
    assert.equal(devView.status, 200)
    const devDelete = await server.api(`/api/collections/projects/records/${project.body.id}`, {
      method: "DELETE",
      token: dev.token,
    })
    assert.notEqual(devDelete.status, 204)

    const guestList = await server.api("/api/collections/projects/records")
    assert.equal(guestList.body.totalItems, 0)
  })
})

describe("rate limits", () => {
  test("are on after migrating", () => {
    assert.equal(migratedSettings.rateLimits.enabled, true)
    assert.ok(migratedSettings.rateLimits.rules.some((r) => r.label === "/api/files/"))
  })

  test("throttle password guessing", async () => {
    await server.setRateLimits(true)
    try {
      const statuses = []
      for (let i = 0; i < 6; i++) {
        const res = await server.api("/api/collections/users/auth-with-password", {
          method: "POST",
          json: { identity: "nobody@example.com", password: "wrong-password" },
        })
        statuses.push(res.status)
      }
      assert.ok(statuses.includes(429), `expected a 429, got ${statuses.join(",")}`)
    } finally {
      await server.setRateLimits(false)
    }
  })
})
