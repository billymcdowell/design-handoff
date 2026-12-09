/// <reference path="../pb_data/types.d.ts" />

// New users (e.g. via Microsoft OAuth2, which only maps name/email/avatar)
// default to the "developer" role when none is set. Admins promote designers
// manually in PocketBase Admin — OAuth can never self-escalate.
onRecordCreate((e) => {
  if (!e.record.get("role")) {
    e.record.set("role", "developer")
  }
  e.next()
}, "users")

// Self-service sign-up (records API or a first Microsoft login) can't pick a
// role: anyone could otherwise register as a designer. Only a superuser
// creating the user may set it.
onRecordCreateRequest((e) => {
  if (!e.hasSuperuserAuth()) {
    e.record.set("role", "developer")
  }
  e.next()
}, "users")

// First Microsoft sign-in creates the account. It always starts as a
// developer, and DH_ALLOWED_EMAIL_DOMAINS (comma-separated, e.g.
// "example.com,example.co.uk") limits which work accounts may sign up.
// Existing accounts and accounts an admin creates are not affected.
onRecordAuthWithOAuth2Request((e) => {
  if (e.isNewRecord) {
    const allowed = ($os.getenv("DH_ALLOWED_EMAIL_DOMAINS") || "")
      .split(",")
      .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
      .filter((d) => d)
    if (allowed.length > 0) {
      const email = String((e.oAuth2User && e.oAuth2User.email) || e.createData.email || "").toLowerCase()
      const domain = email.slice(email.lastIndexOf("@") + 1)
      if (!email.includes("@") || !allowed.includes(domain)) {
        throw new ForbiddenError("This email domain can't sign up here. Ask an admin to create your account.")
      }
    }
    e.createData["role"] = "developer"
  }
  e.next()
}, "users")

// oauth_sessions: never accept a token on create (plugin only opens an empty
// relay). Prevents planting a forged JWT without completing Microsoft login.
onRecordCreate((e) => {
  e.record.set("token", "")
  e.next()
}, "oauth_sessions")

// oauth_sessions: single-use — reject updates once a token is already set.
onRecordUpdate((e) => {
  const previous = e.record.original()
  if (previous && previous.getString("token")) {
    throw new BadRequestError("OAuth session already consumed.")
  }
  e.next()
}, "oauth_sessions")

// Expire abandoned oauth_sessions (~5 min TTL). Runs every minute.
cronAdd("cleanup_oauth_sessions", "* * * * *", () => {
  const cutoff = new Date(Date.now() - 5 * 60 * 1000).toISOString().replace("T", " ")
  try {
    const records = $app.findRecordsByFilter(
      "oauth_sessions",
      "created < {:cutoff}",
      "",
      200,
      0,
      { cutoff },
    )
    for (const record of records) {
      try {
        $app.delete(record)
      } catch (_) {
        /* ignore per-record failures */
      }
    }
  } catch (_) {
    /* collection may not exist yet during first boot */
  }
})

// projects.frame_count counts screens, not versions, and follows deletes. The
// plugin still bumps it on publish; these hooks correct it as frames land.
onRecordAfterCreateSuccess((e) => {
  require(`${__hooks}/frame-count.js`)(e.app, e.record.getString("project"))
  e.next()
}, "frames")

onRecordAfterDeleteSuccess((e) => {
  require(`${__hooks}/frame-count.js`)(e.app, e.record.getString("project"))
  e.next()
}, "frames")

// Serve the Vite build from pb_public. The second arg enables index.html
// fallback so React Router client routes (e.g. /projects/:id, /oauth/callback)
// work on refresh.
//
// Important: a custom catch-all that only calls e.next() for dotted paths
// intercepts PocketBase's built-in static handler and returns empty 200s
// (no Content-Type) for JS/CSS — which browsers reject as MIME failures.
//
// The build is served gzipped. Vite fingerprints /assets/* file names, so those
// are cached for a year; index.html and client routes always revalidate so a
// new deploy is picked up. A missing asset falls back to index.html, which
// must not be cached as immutable, hence the stat.
routerAdd(
  "GET",
  "/{path...}",
  $apis.static(`${__hooks}/../pb_public`, true),
  $apis.gzip(),
  (e) => {
    const path = e.request.url.path
    let fingerprinted = false
    if (path.startsWith("/assets/")) {
      try {
        fingerprinted = !$os.stat(`${__hooks}/../pb_public${path}`).isDir()
      } catch (_) {
        /* not a built file */
      }
    }
    e.response
      .header()
      .set("Cache-Control", fingerprinted ? "public, max-age=31536000, immutable" : "no-cache")
    return e.next()
  },
)
