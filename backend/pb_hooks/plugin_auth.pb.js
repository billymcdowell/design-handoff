/// <reference path="../pb_data/types.d.ts" />
// Sign-in relay for the Figma plugin.
//
// The plugin can't receive an OAuth redirect, so a browser approves the
// sign-in for it:
//
// 1. The plugin makes a random secret, then calls
//    POST /api/plugin-auth/sessions {secret}. It gets back a session id and a
//    short code, shows the code, and opens /oauth/start?session=<id>.
// 2. The web page loads GET /api/plugin-auth/sessions/<id> and shows the same
//    code. The person checks that the codes match, signs in (Microsoft, or
//    their existing web session) and the page calls
//    POST /api/plugin-auth/sessions/<id>/complete as that user.
// 3. The plugin polls POST /api/plugin-auth/sessions/<id>/claim {secret}.
//    Once approved, it receives a fresh auth token and the session is deleted.
//
// The link alone is useless: claiming needs the secret, which never leaves
// the plugin. The oauth_sessions collection itself is superuser-only.

routerAdd("POST", "/api/plugin-auth/sessions", (e) => {
  const lib = require(`${__hooks}/lib/plugin_auth.js`)
  const secret = e.requestInfo().body.secret
  if (!lib.validSecret(secret)) {
    throw new BadRequestError("Send a random secret of 32 to 256 characters.")
  }
  const record = new Record($app.findCollectionByNameOrId("oauth_sessions"))
  record.set("secret_hash", lib.hashSecret(secret))
  record.set("code", lib.newCode())
  $app.save(record)
  return e.json(200, { id: record.id, code: record.getString("code"), expiresIn: lib.TTL_SECONDS })
})

routerAdd("GET", "/api/plugin-auth/sessions/{id}", (e) => {
  const lib = require(`${__hooks}/lib/plugin_auth.js`)
  const record = lib.findActive(e.request.pathValue("id"))
  if (!record || record.getString("user")) {
    throw new NotFoundError("This sign-in link has expired or was already used. Start again from the Figma plugin.")
  }
  return e.json(200, { code: record.getString("code") })
})

routerAdd(
  "POST",
  "/api/plugin-auth/sessions/{id}/complete",
  (e) => {
    const lib = require(`${__hooks}/lib/plugin_auth.js`)
    const record = lib.findActive(e.request.pathValue("id"))
    if (!record || record.getString("user")) {
      throw new NotFoundError("This sign-in link has expired or was already used. Start again from the Figma plugin.")
    }
    record.set("user", e.auth.id)
    $app.save(record)
    return e.json(200, { ok: true })
  },
  $apis.requireAuth("users"),
)

routerAdd("POST", "/api/plugin-auth/sessions/{id}/claim", (e) => {
  const lib = require(`${__hooks}/lib/plugin_auth.js`)
  const secret = e.requestInfo().body.secret
  const record = lib.findActive(e.request.pathValue("id"))
  if (!record || !lib.validSecret(secret) || !$security.equal(record.getString("secret_hash"), lib.hashSecret(secret))) {
    throw new NotFoundError("Sign-in expired. Start again from the Figma plugin.")
  }
  const userId = record.getString("user")
  if (!userId) {
    return e.json(202, { status: "pending" })
  }
  const user = $app.findRecordById("users", userId)
  $app.delete(record)
  return $apis.recordAuthResponse(e, user, "plugin", null)
})

// Expired or abandoned sessions.
cronAdd("cleanup_oauth_sessions", "* * * * *", () => {
  try {
    require(`${__hooks}/lib/plugin_auth.js`).deleteExpired()
  } catch (err) {
    $app.logger().warn("oauth_sessions cleanup failed", "error", String(err))
  }
})
