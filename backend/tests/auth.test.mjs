import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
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

describe("plugin sign-in relay", () => {
  const secret = () => randomBytes(32).toString("hex")

  test("the collection can't be reached through the records API", async () => {
    const dev = await server.createUser("dev-relay-api@example.com", "developer")
    for (const token of [undefined, dev.token]) {
      const list = await server.api("/api/collections/oauth_sessions/records", { token })
      assert.equal(list.status, 403)
      const create = await server.api("/api/collections/oauth_sessions/records", { method: "POST", token, json: {} })
      assert.notEqual(create.status, 200)
    }
  })

  test("full flow: start, show code, approve, claim once", async () => {
    const user = await server.createUser("relay@example.com", "designer")
    const s = secret()

    const start = await server.api("/api/plugin-auth/sessions", { method: "POST", json: { secret: s } })
    assert.equal(start.status, 200, JSON.stringify(start.body))
    assert.match(start.body.code, /^[A-Z2-9]{3}-[A-Z2-9]{3}$/)
    const id = start.body.id

    const shown = await server.api(`/api/plugin-auth/sessions/${id}`)
    assert.equal(shown.status, 200)
    assert.equal(shown.body.code, start.body.code)
    assert.equal(shown.body.secret_hash, undefined)

    const pending = await server.api(`/api/plugin-auth/sessions/${id}/claim`, { method: "POST", json: { secret: s } })
    assert.equal(pending.status, 202)

    const guestComplete = await server.api(`/api/plugin-auth/sessions/${id}/complete`, { method: "POST" })
    assert.equal(guestComplete.status, 401)

    const complete = await server.api(`/api/plugin-auth/sessions/${id}/complete`, { method: "POST", token: user.token })
    assert.equal(complete.status, 200, JSON.stringify(complete.body))

    const again = await server.api(`/api/plugin-auth/sessions/${id}/complete`, { method: "POST", token: user.token })
    assert.equal(again.status, 404)

    const wrong = await server.api(`/api/plugin-auth/sessions/${id}/claim`, { method: "POST", json: { secret: secret() } })
    assert.equal(wrong.status, 404)

    const claim = await server.api(`/api/plugin-auth/sessions/${id}/claim`, { method: "POST", json: { secret: s } })
    assert.equal(claim.status, 200, JSON.stringify(claim.body))
    assert.equal(claim.body.record.id, user.record.id)
    assert.equal(claim.body.record.email, "relay@example.com")

    const refresh = await server.api("/api/collections/users/auth-refresh", { method: "POST", token: claim.body.token })
    assert.equal(refresh.status, 200)

    const reclaim = await server.api(`/api/plugin-auth/sessions/${id}/claim`, { method: "POST", json: { secret: s } })
    assert.equal(reclaim.status, 404)
  })

  test("rejects short secrets", async () => {
    const res = await server.api("/api/plugin-auth/sessions", { method: "POST", json: { secret: "short" } })
    assert.equal(res.status, 400)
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
