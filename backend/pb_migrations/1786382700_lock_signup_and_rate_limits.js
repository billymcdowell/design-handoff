/// <reference path="../pb_data/types.d.ts" />
/**
 * Close open sign-up and turn on PocketBase's rate limiter.
 *
 * Sign-up: the users collection kept PocketBase's default createRule (""), so
 * anyone who could reach the server could register through the API and read
 * every design. Accounts are now created by a superuser in the Admin UI, or by
 * a first Microsoft (OAuth2) sign-in, which PocketBase runs as an internal
 * create with @request.context = "oauth2". DH_ALLOWED_EMAIL_DOMAINS (see
 * pb_hooks/main.pb.js) can further limit who that first sign-in may create.
 *
 * Rate limits: rules are per client IP. Exact labels are matched before path
 * prefixes, and prefixes are matched in the order listed, so the specific
 * prefixes come before "/api/". Images in the web app are loaded without an
 * Authorization header and so count as guest traffic, hence the generous
 * /api/files/ rule. Behind a reverse proxy, set Settings → Trusted proxy so
 * the limiter sees the user's IP rather than the proxy's.
 *
 * An install that already enabled rate limiting keeps its own rules.
 */

const RULES = [
  // Sign-in (password, OAuth2, OTP): blunts password guessing.
  { label: "*:auth", audience: "", duration: 3, maxRequests: 3 },
  // Endpoints that send email.
  { label: "*:requestPasswordReset", audience: "", duration: 60, maxRequests: 3 },
  { label: "*:requestVerification", audience: "", duration: 60, maxRequests: 3 },
  { label: "*:requestOTP", audience: "", duration: 60, maxRequests: 3 },
  { label: "*:requestEmailChange", audience: "", duration: 60, maxRequests: 3 },
  // Guests can't create anything any more; keep any future public form cheap.
  { label: "*:create", audience: "@guest", duration: 5, maxRequests: 10 },
  // The plugin publishes through /api/batch, several requests at a time.
  { label: "/api/batch", audience: "@guest", duration: 1, maxRequests: 3 },
  { label: "/api/batch", audience: "@auth", duration: 1, maxRequests: 20 },
  // Plugin sign-in relay: the plugin polls every couple of seconds.
  { label: "/api/plugin-auth/", audience: "", duration: 60, maxRequests: 300 },
  // Frame images, thumbnails and previews.
  { label: "/api/files/", audience: "", duration: 10, maxRequests: 1000 },
  { label: "/api/", audience: "@guest", duration: 10, maxRequests: 150 },
  { label: "/api/", audience: "@auth", duration: 10, maxRequests: 3000 },
]

const POCKETBASE_DEFAULT_RULES = [
  { label: "*:auth", audience: "", duration: 3, maxRequests: 2 },
  { label: "*:create", audience: "", duration: 5, maxRequests: 20 },
  { label: "/api/batch", audience: "", duration: 1, maxRequests: 3 },
  { label: "/api/", audience: "", duration: 10, maxRequests: 300 },
]

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId("users")
    users.createRule = '@request.context = "oauth2"'
    app.save(users)

    const settings = app.settings()
    if (!settings.rateLimits.enabled) {
      unmarshal({ rateLimits: { enabled: true, rules: RULES } }, settings)
      app.save(settings)
    }
  },
  (app) => {
    const users = app.findCollectionByNameOrId("users")
    users.createRule = ""
    app.save(users)

    const settings = app.settings()
    unmarshal({ rateLimits: { enabled: false, rules: POCKETBASE_DEFAULT_RULES } }, settings)
    app.save(settings)
  },
)
