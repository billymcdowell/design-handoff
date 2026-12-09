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

// projects.frame_count counts screens, not versions, and follows deletes.
onRecordAfterCreateSuccess((e) => {
  require(`${__hooks}/frame-count.js`)(e.app, e.record.getString("project"))
  e.next()
}, "frames")

onRecordAfterDeleteSuccess((e) => {
  require(`${__hooks}/frame-count.js`)(e.app, e.record.getString("project"))
  e.next()
}, "frames")

// Foundations and the component catalogue are shared rows that the plugin
// and the web app read, merge and write back. A write that carries
// expected_updated is refused when someone else saved in between, so the
// client re-reads and merges instead of overwriting their changes.
onRecordUpdateRequest(
  (e) => {
    const expected = e.requestInfo().body.expected_updated
    if (expected !== undefined && expected !== e.record.original().getString("updated")) {
      throw new ApiError(409, "Someone else saved this at the same time. Try again.")
    }
    e.next()
  },
  "foundations",
  "component_libraries",
)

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
