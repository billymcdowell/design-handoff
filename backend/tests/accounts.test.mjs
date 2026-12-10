// Sign-up roles and the Figma plugin's Microsoft sign-in relay.

import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { after, before, describe, test } from "node:test"
import { PASSWORD, startServer } from "./helpers.mjs"

let server

before(async () => {
  server = await startServer()
  await server.setRateLimits(false)
})
after(async () => {
  await server?.stop()
})

function signUp(email, fields = {}, token) {
  return server.api("/api/collections/users/records", {
    method: "POST",
    token,
    json: { email, password: PASSWORD, passwordConfirm: PASSWORD, ...fields },
  })
}

describe("sign-up", () => {
  test("someone signing themselves up can't choose the designer role", async () => {
    const res = await signUp("self-designer@example.com", { role: "designer" })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    const admin = await server.adminToken()
    const stored = await server.api(`/api/collections/users/records/${res.body.id}`, { token: admin })
    assert.equal(stored.body.role, "developer")
  })

  test("a signed-in developer can't create a designer either", async () => {
    const dev = await server.createUser("dev@example.com", "developer")
    const res = await signUp("made-by-dev@example.com", { role: "designer" }, dev.token)
    assert.equal(res.status, 200, JSON.stringify(res.body))
    const admin = await server.adminToken()
    const stored = await server.api(`/api/collections/users/records/${res.body.id}`, { token: admin })
    assert.equal(stored.body.role, "developer")
  })

  test("a superuser can still create a designer", async () => {
    const designer = await server.createUser("real-designer@example.com", "designer")
    assert.equal(designer.record.role, "designer")
  })
})

describe("plugin sign-in relay", () => {
  const sessionId = () => randomBytes(16).toString("hex")

  test("the web app can hand the plugin its token once", async () => {
    const id = sessionId()
    // The plugin opens an empty relay without signing in. A token sent now is dropped.
    const opened = await server.api("/api/collections/oauth_sessions/records", {
      method: "POST",
      json: { id, token: "forged.jwt.value" },
    })
    assert.equal(opened.status, 200, JSON.stringify(opened.body))
    assert.equal(opened.body.token, "")

    // After Microsoft sign-in, /oauth/callback writes the user's token. This
    // update failed on PocketBase 0.39 before the hook used record.original().
    const user = await server.createUser("plugin-user@example.com", "designer")
    const written = await server.api(`/api/collections/oauth_sessions/records/${id}`, {
      method: "PATCH",
      token: user.token,
      json: { token: user.token },
    })
    assert.equal(written.status, 200, JSON.stringify(written.body))

    // The plugin polls the relay and picks the token up.
    const polled = await server.api(`/api/collections/oauth_sessions/records/${id}`)
    assert.equal(polled.status, 200)
    assert.equal(polled.body.token, user.token)

    // A used relay can't be overwritten.
    const other = await server.createUser("someone-else@example.com", "developer")
    const again = await server.api(`/api/collections/oauth_sessions/records/${id}`, {
      method: "PATCH",
      token: other.token,
      json: { token: other.token },
    })
    assert.equal(again.status, 400)
    const after = await server.api(`/api/collections/oauth_sessions/records/${id}`)
    assert.equal(after.body.token, user.token)
  })
})
