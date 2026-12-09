/// <reference path="../pb_data/types.d.ts" />
// Server settings from the environment, and small public/self-service routes.

// Apply environment settings on every start, so changing them only needs a
// restart. Settings an admin changes in /_/ are overwritten only for the
// values the environment sets.
onBootstrap((e) => {
  e.next()
  const config = require(`${__hooks}/lib/config.js`)

  // DH_PRIVATE_FILES: images need a file token, so a pasted image URL
  // doesn't show unreleased designs to anyone who has it.
  const isPrivate = config.privateFiles()
  const changed = {}
  for (const [collection, field] of config.FILE_FIELDS) {
    try {
      const col = changed[collection] || $app.findCollectionByNameOrId(collection)
      const f = col.fields.getByName(field)
      if (f && f.protected !== isPrivate) {
        f.protected = isPrivate
        changed[collection] = col
      }
    } catch (_) {
      /* collection missing on a partial install */
    }
  }
  // File tokens last 3 minutes by default. The web app adds the token to
  // every image URL, so a short token would make images download again every
  // few minutes. Give them an hour unless an admin already set a longer time.
  if (isPrivate) {
    try {
      const users = changed.users || $app.findCollectionByNameOrId("users")
      if (users.fileToken.duration < config.FILE_TOKEN_SECONDS) {
        users.fileToken.duration = config.FILE_TOKEN_SECONDS
        changed.users = users
      }
    } catch (_) {
      /* users collection missing on a partial install */
    }
  }
  for (const name of Object.keys(changed)) {
    $app.save(changed[name])
  }

  // DH_BACKUP_CRON / DH_BACKUP_KEEP: scheduled backups into pb_data/backups
  // (or S3, if configured in Settings → Backups).
  const cron = config.backupCron()
  if (cron) {
    const settings = $app.settings()
    if (settings.backups.cron !== cron || settings.backups.cronMaxKeep !== config.backupKeep()) {
      settings.backups.cron = cron
      settings.backups.cronMaxKeep = config.backupKeep()
      $app.save(settings)
    }
  }
})

// Lets the plugin check an address really is a Design Handoff server, and
// tells the web app whether images need file tokens.
routerAdd("GET", "/api/design-handoff/info", (e) => {
  const config = require(`${__hooks}/lib/config.js`)
  return e.json(200, { name: "design-handoff", privateFiles: config.privateFiles() })
})

// A long-lived token for MCP clients (Cursor, Claude), so developers don't
// copy a 5-day session token out of DevTools. It reads with the user's own
// permissions. Revoke all of a user's tokens with /api/design-handoff/revoke-tokens.
routerAdd(
  "POST",
  "/api/design-handoff/mcp-token",
  (e) => {
    const body = e.requestInfo().body
    const days = Math.min(365, Math.max(1, parseInt(body.days, 10) || 90))
    const token = e.auth.newStaticAuthToken(days * 24 * 60 * 60 * 1000 * 1000 * 1000)
    const expires = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()
    return e.json(200, { token, expires })
  },
  $apis.requireAuth("users"),
)

// Signs the user out everywhere: every session, plugin and MCP token stops
// working. Returns a fresh session for the caller.
routerAdd(
  "POST",
  "/api/design-handoff/revoke-tokens",
  (e) => {
    const user = $app.findRecordById("users", e.auth.id)
    user.refreshTokenKey()
    $app.save(user)
    return $apis.recordAuthResponse(e, user, "", null)
  },
  $apis.requireAuth("users"),
)

// What a self-hoster still has to set up, for the web app's Server setup
// page. Booleans and counts only, no secrets; designers only, as they run
// the workspace.
routerAdd(
  "GET",
  "/api/design-handoff/setup",
  (e) => {
    if (e.auth.getString("role") !== "designer") {
      throw new ForbiddenError("Only designers can see the server setup.")
    }
    const config = require(`${__hooks}/lib/config.js`)
    const settings = $app.settings()
    const users = $app.findCollectionByNameOrId("users")
    const providers = users.oauth2.enabled ? users.oauth2.providers.map((p) => p.name) : []
    let superusers = 0
    try {
      superusers = $app.countRecords("_superusers")
    } catch (_) {
      /* leave 0 */
    }
    return e.json(200, {
      appUrl: settings.meta.appURL,
      microsoft: providers.includes("microsoft"),
      password: users.passwordAuth.enabled,
      allowedEmailDomains: config.allowedEmailDomains(),
      smtp: settings.smtp.enabled,
      backups: settings.backups.cron,
      s3Backups: settings.backups.s3.enabled,
      s3Storage: settings.s3.enabled,
      rateLimits: settings.rateLimits.enabled,
      trustedProxy: settings.trustedProxy.headers.length > 0,
      privateFiles: config.privateFiles(),
      keepVersions: config.keepVersions(),
      superusers,
    })
  },
  $apis.requireAuth("users"),
)
