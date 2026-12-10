/// <reference path="../../pb_data/types.d.ts" />
/**
 * Webhooks: the event catalog, the outbox rows written by record hooks,
 * Standard Webhooks signing, and the delivery worker.
 *
 * PocketBase runs each hook handler in its own scope, so webhooks.pb.js loads
 * this module with require() inside every handler. Write it in plain ES2015+
 * without `?.` or `??`, which the hooks runtime may not parse.
 *
 * Flow: a record hook calls queueEvent() after a change is saved, inside the
 * same transaction, so a webhook_deliveries row exists only if the change
 * commits. The cron worker sends due rows, records each attempt, and retries
 * failures on RETRY_DELAYS_MINUTES. Receivers get at-least-once delivery and
 * can dedupe on the webhook-id header (the delivery id).
 */

const WEBHOOKS = "webhooks"
const DELIVERIES = "webhook_deliveries"

/**
 * Collections that send events, and each one's event prefix. Left out on
 * purpose: layers, layer_details and library_component_variants (hundreds
 * per publish; frame.* and component.* cover them), oauth_sessions (holds
 * sign-in tokens), and the webhook collections themselves.
 */
const RESOURCES = {
  projects: "project",
  sections: "section",
  frames: "frame",
  foundations: "foundations",
  component_libraries: "component_library",
  library_components: "component",
  feedback: "feedback",
  users: "user",
}

/**
 * Every event a webhook can subscribe to. `adminOnly` events carry data that
 * only PocketBase Admins can read, so they go only to webhooks with no owner.
 */
const EVENTS = [
  { type: "project.created", group: "Projects", description: "A project is created." },
  { type: "project.updated", group: "Projects", description: "A project is renamed, or its Figma link or frame count changes." },
  { type: "project.deleted", group: "Projects", description: "A project is deleted. Its sections and frames send their own deleted events." },
  { type: "section.created", group: "Sections", description: "A section is added to a project." },
  { type: "section.updated", group: "Sections", description: "A section is renamed or reordered." },
  { type: "section.deleted", group: "Sections", description: "A section is deleted. Its frames stay in the project." },
  { type: "frame.created", group: "Frames", description: "A frame is published from Figma. Each publish of a changed frame adds a version." },
  { type: "frame.updated", group: "Frames", description: "A frame version changes, for example when it moves to another section." },
  { type: "frame.deleted", group: "Frames", description: "A frame version is deleted." },
  { type: "foundations.created", group: "Foundations", description: "Variables and styles are synced for the first time." },
  { type: "foundations.updated", group: "Foundations", description: "Variables and styles are synced, or a source file is removed. Includes a summary of the changes." },
  { type: "foundations.deleted", group: "Foundations", description: "The foundations catalog is deleted." },
  { type: "component_library.created", group: "Components", description: "Components are synced for the first time." },
  { type: "component_library.updated", group: "Components", description: "Components are synced, or a source file is removed. Includes a summary of the changes." },
  { type: "component_library.deleted", group: "Components", description: "The components library is deleted." },
  { type: "component.created", group: "Components", description: "A component is synced from Figma for the first time." },
  { type: "component.updated", group: "Components", description: "A component or one of its variants changes." },
  { type: "component.deleted", group: "Components", description: "A component is removed from the library." },
  { type: "feedback.created", group: "Feedback", description: "Someone sends feedback about Design Handoff.", adminOnly: true },
  { type: "feedback.updated", group: "Feedback", description: "Feedback is edited in PocketBase Admin.", adminOnly: true },
  { type: "feedback.deleted", group: "Feedback", description: "Feedback is deleted.", adminOnly: true },
  { type: "user.created", group: "Accounts", description: "An account is created, including a first sign-in with Microsoft.", adminOnly: true },
  { type: "user.updated", group: "Accounts", description: "An account changes, for example its name or role.", adminOnly: true },
  { type: "user.deleted", group: "Accounts", description: "An account is deleted.", adminOnly: true },
]

const EVENT_BY_TYPE = {}
for (const event of EVENTS) EVENT_BY_TYPE[event.type] = event

/** Event sent by the Send test button. It can't be subscribed to. */
const TEST_EVENT = "webhook.test"

/** Large JSON fields left out of payloads. Updates still list them in changed_fields. */
const OMIT_FIELDS = {
  foundations: ["data"],
  component_libraries: ["data"],
}

const TIMEOUT_SECONDS = 10
/** Wait before each retry. A delivery is tried once, then once per entry: 8 attempts over about 2 days. */
const RETRY_DELAYS_MINUTES = [1, 5, 30, 120, 360, 720, 1440]
const MAX_ATTEMPTS = RETRY_DELAYS_MINUTES.length + 1
/** Sent and failed deliveries are deleted after this many days. */
const KEEP_DAYS = 30
const RESPONSE_BODY_MAX = 2000
const ERROR_MAX = 1000
const USER_AGENT = "Design-Handoff-Webhooks/1"

// Worker timing. The cron job starts every minute and runs for most of it,
// so new deliveries go out within about a second.
const POLL_MS = 250
const SCAN_EVERY_MS = 5000
const BATCH_SIZE = 25
const LOCK_STALE_MS = 60 * 1000

// $app.store() keys, shared by every hooks runtime in this process.
const ACTOR_KEY = "webhooks.actor."
const DELETING_KEY = "webhooks.deleting."
const WAKE_KEY = "webhooks.wake"
const LOCK_KEY = "webhooks.worker"

// ─── Small helpers ──────────────────────────────────────────

function appUrl() {
  return String($app.settings().meta.appURL || "").replace(/\/+$/, "")
}

function logError(message, err) {
  $app.logger().error("webhooks: " + message, "error", errorMessage(err))
}

function errorMessage(err) {
  const text = String((err && err.message) || err || "Unknown error")
  return text.replace(/^GoError:\s*/, "").slice(0, ERROR_MAX)
}

/** A new id that matches the collection's id pattern, so a record can be referenced before it's saved. */
function newRecordId(collection) {
  const idField = collection.fields.getByName("id")
  const pattern = (idField && idField.autogeneratePattern) || "[a-z0-9]{15}"
  return $security.randomStringByRegex(pattern)
}

function minutesFromNow(minutes) {
  return new DateTime().add(minutes * 60 * 1e9)
}

function parseJson(text, fallback) {
  try {
    const value = JSON.parse(text)
    return value === null || value === undefined ? fallback : value
  } catch (_) {
    return fallback
  }
}

// ─── Base64 and signing ─────────────────────────────────────
// The hooks runtime has no btoa/atob, so these work on byte arrays.

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

function base64FromBytes(bytes) {
  let out = ""
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = i + 1 < bytes.length ? bytes[i + 1] : -1
    const c = i + 2 < bytes.length ? bytes[i + 2] : -1
    const n = (a << 16) | ((b < 0 ? 0 : b) << 8) | (c < 0 ? 0 : c)
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63]
    out += b < 0 ? "=" : B64[(n >> 6) & 63]
    out += c < 0 ? "=" : B64[n & 63]
  }
  return out
}

function bytesFromBase64(text) {
  const clean = String(text).replace(/[^A-Za-z0-9+/]/g, "")
  const bytes = []
  let buffer = 0
  let bits = 0
  for (let i = 0; i < clean.length; i++) {
    buffer = (buffer << 6) | B64.indexOf(clean[i])
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes.push((buffer >> bits) & 255)
    }
  }
  return bytes
}

function bytesFromHex(hex) {
  const bytes = []
  for (let i = 0; i + 1 < hex.length; i += 2) bytes.push(parseInt(hex.substr(i, 2), 16))
  return bytes
}

/**
 * A Standard Webhooks secret: "whsec_" + base64 of the HMAC key. The key is
 * 32 random ASCII letters and digits, so it passes unchanged through the
 * runtime's UTF-8 strings into $security.hs256.
 */
function generateSecret() {
  const key = $security.randomString(32)
  const bytes = []
  for (let i = 0; i < key.length; i++) bytes.push(key.charCodeAt(i))
  return "whsec_" + base64FromBytes(bytes)
}

function secretKey(secret) {
  const raw = String(secret || "")
  const bytes = bytesFromBase64(raw.indexOf("whsec_") === 0 ? raw.slice(6) : raw)
  return String.fromCharCode.apply(null, bytes)
}

/** webhook-signature header: "v1," + base64(HMAC-SHA256(key, "{id}.{timestamp}.{body}")). */
function sign(secret, id, timestamp, body) {
  const hex = $security.hs256(id + "." + timestamp + "." + body, secretKey(secret))
  return "v1," + base64FromBytes(bytesFromHex(hex))
}

// ─── Who made the change ────────────────────────────────────

function actorKey(collectionName, id) {
  return ACTOR_KEY + collectionName + "." + id
}

/**
 * Request hooks call this for every create, update and delete of a source
 * collection. It records who is signed in for the record hook further down
 * the chain, then runs the rest of the request. New records get their id now
 * so the record hook can find the entry.
 */
function withActor(e) {
  if (!e.auth) {
    e.next()
    return
  }
  const collection = e.record.collection()
  if (!e.record.id) e.record.set("id", newRecordId(collection))

  const actor = e.hasSuperuserAuth()
    ? { type: "admin", id: e.auth.id }
    : { type: "user", id: e.auth.id, name: e.auth.getString("name") }
  const key = actorKey(collection.name, e.record.id)
  $app.store().set(key, JSON.stringify(actor))
  try {
    e.next()
  } finally {
    $app.store().remove(key)
  }
}

function readActor(collectionName, id) {
  const raw = $app.store().get(actorKey(collectionName, id))
  return raw ? parseJson(raw, null) : null
}

// ─── Building events ────────────────────────────────────────

/** The record as the API would return it. Account emails are included: only admin webhooks get user events. */
function exportRecord(record) {
  let source = record
  if (record.collection().isAuth()) {
    source = record.clone()
    source.ignoreEmailVisibility(true)
  }
  const data = JSON.parse(JSON.stringify(source))
  delete data.expand
  return data
}

function withoutFields(data, names) {
  const out = {}
  for (const key in data) {
    if (names.indexOf(key) === -1) out[key] = data[key]
  }
  return out
}

/** Fields whose value changed, ignoring autodate fields such as `updated`. */
function changedFields(collection, before, after) {
  const changed = []
  for (const field of collection.fields) {
    if (field.type() === "autodate" || field.hidden) continue
    const name = field.name
    if (JSON.stringify(before[name]) !== JSON.stringify(after[name])) changed.push(name)
  }
  return changed
}

function deletingKey(collectionName, id) {
  return DELETING_KEY + collectionName + "." + id
}

/**
 * Delete hooks wrap e.next() in this. PocketBase removes a row before it
 * cascades to the rows that point at it, so a frame deleted with its project
 * can't look the project up any more; this keeps its name findable meanwhile.
 */
function whileDeleting(record, next) {
  const key = deletingKey(record.collection().name, record.id)
  $app.store().set(key, JSON.stringify({ id: record.id, name: record.getString("name") }))
  try {
    next()
  } finally {
    $app.store().remove(key)
  }
}

function nameRef(app, collectionName, id) {
  if (!id) return null
  try {
    const record = app.findRecordById(collectionName, id)
    return { id: record.id, name: record.getString("name") }
  } catch (_) {
    const deleting = $app.store().get(deletingKey(collectionName, id))
    return deleting ? parseJson(deleting, null) : null
  }
}

function lastHistoryEntry(record) {
  const data = parseJson(record.getString("data"), {})
  const history = Array.isArray(data.history) ? data.history : []
  return history.length ? history[history.length - 1] : null
}

/** Extra fields that save receivers an API call: the parent project and section, or what a sync changed. */
function eventContext(app, record, action) {
  const name = record.collection().name
  if (name === "frames") {
    return {
      project: nameRef(app, "projects", record.getString("project")),
      section: nameRef(app, "sections", record.getString("section")),
    }
  }
  if (name === "sections") {
    return { project: nameRef(app, "projects", record.getString("project")) }
  }
  if (name === "foundations" || name === "component_libraries") {
    if (action === "deleted") return { summary: null }
    const latest = lastHistoryEntry(record)
    if (action === "updated") {
      const previous = lastHistoryEntry(record.original())
      if (latest && previous && previous.id === latest.id) return { summary: null }
    }
    return { summary: latest }
  }
  return {}
}

function appPath(record) {
  const id = record.id
  switch (record.collection().name) {
    case "projects":
      return "/projects/" + id
    case "sections":
      return "/projects/" + record.getString("project") + "#section-" + id
    case "frames":
      return "/frame/" + id + "?projectId=" + record.getString("project")
    case "foundations":
      return "/foundations"
    case "component_libraries":
      return "/components"
    case "library_components":
      return "/components/" + encodeURIComponent(record.getString("key"))
    default:
      return null
  }
}

/** Absolute links to the record in the web app and the API, and to its files. Empty for deletes. */
function eventLinks(record, exported, action) {
  if (action === "deleted") return { app: null, api: null, files: {} }
  const base = appUrl()
  const collection = record.collection()
  const path = appPath(record)
  const files = {}
  for (const field of collection.fields) {
    if (field.type() !== "file") continue
    const value = exported[field.name]
    const names = Array.isArray(value) ? value : value ? [value] : []
    if (!names.length) continue
    const urls = names.map(
      (file) => base + "/api/files/" + collection.id + "/" + record.id + "/" + encodeURIComponent(file),
    )
    files[field.name] = Array.isArray(value) ? urls : urls[0]
  }
  return {
    app: path ? base + path : null,
    api: base + "/api/collections/" + collection.name + "/records/" + record.id,
    files,
  }
}

function subscribedTypes(hook) {
  const types = parseJson(hook.getString("events"), [])
  return Array.isArray(types) ? types : []
}

/** Active webhooks that want this event type. */
function subscribers(app, type) {
  let hooks
  try {
    hooks = app.findAllRecords(WEBHOOKS, $dbx.hashExp({ paused: false }))
  } catch (_) {
    return [] // the collection doesn't exist yet, e.g. during `migrate up`
  }
  return hooks.filter((hook) => hook.getBool("all_events") || subscribedTypes(hook).indexOf(type) !== -1)
}

/**
 * A webhook only receives records its owner could read through the API, so
 * it never shows anyone more than they could already see. Webhooks with no
 * owner were made by an admin and receive everything.
 */
function canReceive(app, hook, record, event, owners) {
  const ownerId = hook.getString("owner")
  if (!ownerId) return true
  if (event.adminOnly) return false
  const rule = record.collection().viewRule
  if (rule === null || rule === undefined) return false

  if (!(ownerId in owners)) {
    try {
      owners[ownerId] = app.findRecordById("users", ownerId)
    } catch (_) {
      owners[ownerId] = null
    }
  }
  const owner = owners[ownerId]
  if (!owner) return false
  try {
    return app.canAccessRecord(record, new RequestInfo({ auth: owner }), rule)
  } catch (_) {
    return false
  }
}

/**
 * Works out which webhooks get this change and builds the payload. Deletes
 * call it before the row is removed, so access checks and parent lookups
 * still work. Returns the deliveries to save with saveDeliveries().
 */
function prepareEvent(app, record, action) {
  const collection = record.collection()
  const resource = RESOURCES[collection.name]
  if (!resource) return []
  const type = resource + "." + action
  const event = EVENT_BY_TYPE[type]
  if (!event) return []

  const hooks = subscribers(app, type)
  if (!hooks.length) return []

  const current = exportRecord(record)
  const omit = OMIT_FIELDS[collection.name] || []
  const data = { collection: collection.name, action, record: withoutFields(current, omit) }

  if (action === "updated") {
    const before = exportRecord(record.original())
    const changed = changedFields(collection, before, current)
    if (!changed.length) return [] // only `updated` moved, e.g. a re-save with the same values
    const previous = {}
    for (const name of changed) {
      if (omit.indexOf(name) === -1) previous[name] = before[name]
    }
    data.changed_fields = changed
    data.previous = previous
  }

  const owners = {}
  const recipients = hooks.filter((hook) => canReceive(app, hook, record, event, owners))
  if (!recipients.length) return []

  const context = eventContext(app, record, action)
  for (const key in context) data[key] = context[key]
  data.actor = readActor(collection.name, record.id)
  data.links = eventLinks(record, current, action)

  const body = JSON.stringify({ type, timestamp: new Date().toISOString(), data })
  return recipients.map((hook) => ({ webhook: hook.id, type, body }))
}

/** Writes outbox rows. Pass the hook's e.app so they share the change's transaction. */
function saveDeliveries(app, prepared) {
  if (!prepared || !prepared.length) return
  const collection = app.findCollectionByNameOrId(DELIVERIES)
  const now = new DateTime()
  for (const item of prepared) {
    const delivery = new Record(collection)
    delivery.set("webhook", item.webhook)
    delivery.set("event", item.type)
    delivery.set("payload", item.body)
    delivery.set("status", "pending")
    delivery.set("attempts", 0)
    delivery.set("next_attempt_at", now)
    app.save(delivery)
  }
}

/** For create and update hooks, after e.next(). Never throws: a webhook problem must not undo the change. */
function queueEvent(app, record, action) {
  try {
    saveDeliveries(app, prepareEvent(app, record, action))
  } catch (err) {
    logError("could not queue " + action + " event for " + record.collection().name + "/" + record.id, err)
  }
}

/** For delete hooks, before e.next(). Pair with saveDeliveriesSafely() after it. */
function prepareEventSafely(app, record, action) {
  try {
    return prepareEvent(app, record, action)
  } catch (err) {
    logError("could not build " + action + " event for " + record.collection().name + "/" + record.id, err)
    return []
  }
}

function saveDeliveriesSafely(app, prepared) {
  try {
    saveDeliveries(app, prepared)
  } catch (err) {
    logError("could not queue deliveries", err)
  }
}

// ─── Sending ────────────────────────────────────────────────

/**
 * POSTs one delivery and saves the outcome on it. With `retry`, a failure is
 * scheduled again until MAX_ATTEMPTS. Without it (a test or a manual resend),
 * a failure marks the delivery failed, unless it was already waiting for an
 * automatic retry, which then still happens. Returns true on a 2xx response.
 */
function attempt(app, hook, delivery, retry) {
  const body = delivery.getString("payload")
  const timestamp = String(Math.floor(Date.now() / 1000))
  const headers = {
    "content-type": "application/json",
    "user-agent": USER_AGENT,
    "webhook-id": delivery.id,
    "webhook-timestamp": timestamp,
    "webhook-signature": sign(hook.getString("secret"), delivery.id, timestamp, body),
  }

  const started = Date.now()
  let status = 0
  let responseBody = ""
  let error = ""
  try {
    const res = $http.send({ url: hook.getString("url"), method: "POST", body, headers, timeout: TIMEOUT_SECONDS })
    status = res.statusCode
    responseBody = toString(res.body, RESPONSE_BODY_MAX * 2).slice(0, RESPONSE_BODY_MAX)
  } catch (err) {
    error = errorMessage(err)
  }

  const ok = status >= 200 && status < 300
  const attempts = delivery.getInt("attempts") + 1
  const waitingForRetry = delivery.getString("status") === "pending" && !!delivery.getString("next_attempt_at")

  delivery.set("attempts", attempts)
  delivery.set("last_attempt_at", new DateTime())
  delivery.set("response_status", status)
  delivery.set("response_body", responseBody)
  delivery.set("error", error)
  delivery.set("duration_ms", Date.now() - started)

  if (ok) {
    delivery.set("status", "succeeded")
    delivery.set("next_attempt_at", "")
  } else if (retry && attempts < MAX_ATTEMPTS) {
    delivery.set("status", "pending")
    delivery.set("next_attempt_at", minutesFromNow(RETRY_DELAYS_MINUTES[attempts - 1]))
  } else if (!retry && waitingForRetry) {
    // Leave the automatic retry schedule as it was.
  } else {
    delivery.set("status", "failed")
    delivery.set("next_attempt_at", "")
  }

  app.save(delivery)
  return ok
}

/** Sends deliveries that are due, oldest first. Stops early at the deadline. */
function sendDue(deadline) {
  const due = $app.findRecordsByFilter(
    DELIVERIES,
    "status = 'pending' && next_attempt_at != '' && next_attempt_at <= {:now} && webhook.paused = false",
    "next_attempt_at",
    BATCH_SIZE,
    0,
    { now: new DateTime().string() },
  )
  const hooks = {}
  const failing = {}
  for (const delivery of due) {
    if (Date.now() >= deadline) break
    const hookId = delivery.getString("webhook")
    // One failure per endpoint per pass: a down endpoint doesn't hold up the others.
    if (failing[hookId]) continue
    if (!hooks[hookId]) {
      try {
        hooks[hookId] = $app.findRecordById(WEBHOOKS, hookId)
      } catch (_) {
        continue
      }
    }
    try {
      if (!attempt($app, hooks[hookId], delivery, true)) failing[hookId] = true
    } catch (err) {
      failing[hookId] = true
      logError("could not send delivery " + delivery.id, err)
    }
    $app.store().set(LOCK_KEY, Date.now())
  }
}

/**
 * The delivery worker. Cron starts it every minute; it then polls for about
 * `budgetMs`, sending as soon as a new delivery is saved (see wake()) and
 * checking for due retries every few seconds. Cron runs overlap, so a lock in
 * the app store keeps it to one worker; the worker refreshes it as it goes.
 */
function runWorker(budgetMs) {
  const store = $app.store()
  const started = Date.now()
  const lock = store.get(LOCK_KEY)
  if (lock && started - lock < LOCK_STALE_MS) return
  store.set(LOCK_KEY, started)

  try {
    const deadline = started + budgetMs
    let lastScan = 0
    while (Date.now() < deadline) {
      if (store.get(WAKE_KEY) || Date.now() - lastScan >= SCAN_EVERY_MS) {
        store.remove(WAKE_KEY)
        lastScan = Date.now()
        try {
          sendDue(deadline)
        } catch (err) {
          logError("delivery pass failed", err)
        }
      }
      store.set(LOCK_KEY, Date.now())
      sleep(POLL_MS)
    }
  } finally {
    store.remove(LOCK_KEY)
  }
}

/** Called after a delivery row is committed, so the worker sends it on its next poll. */
function wake() {
  $app.store().set(WAKE_KEY, 1)
}

/** Deletes finished deliveries older than KEEP_DAYS. Pending ones are kept. */
function cleanup() {
  const cutoff = new DateTime().add(-KEEP_DAYS * 24 * 60 * 60 * 1e9).string()
  $app
    .db()
    .newQuery("DELETE FROM webhook_deliveries WHERE status != 'pending' AND created < {:cutoff}")
    .bind({ cutoff })
    .execute()
}

// ─── Managing webhooks (request hooks and routes) ───────────

function invalid(field, code, message) {
  const errors = {}
  errors[field] = new ValidationError(code, message)
  return new BadRequestError("Check the webhook settings.", errors)
}

/**
 * Create and update request hooks for `webhooks`: checks the URL and event
 * list, tidies the list, and keeps the secret server-generated.
 */
function validateWebhook(e, isCreate) {
  const record = e.record

  if (isCreate) {
    record.set("secret", generateSecret())
  } else if (record.getString("secret") !== record.original().getString("secret")) {
    throw invalid("secret", "read_only", "The signing secret is generated by the server. Rotate it to get a new one.")
  }

  if (!/^https?:\/\/[^\s/?#]+/i.test(record.getString("url"))) {
    throw invalid("url", "invalid_url", "Enter a URL that starts with http:// or https://.")
  }

  const types = parseJson(record.getString("events"), [])
  if (!Array.isArray(types) || types.some((t) => typeof t !== "string")) {
    throw invalid("events", "invalid_events", "Events must be a list of event types.")
  }
  const unknown = types.filter((t) => !EVENT_BY_TYPE[t])
  if (unknown.length) {
    throw invalid("events", "unknown_event", "Unknown event type: " + unknown.join(", ") + ".")
  }
  if (record.getString("owner") && types.some((t) => EVENT_BY_TYPE[t].adminOnly)) {
    throw invalid(
      "events",
      "admin_only_event",
      "Feedback and account events only go to webhooks an admin creates without an owner.",
    )
  }
  if (!record.getBool("all_events") && !types.length) {
    throw invalid("events", "no_events", "Choose at least one event, or send all events.")
  }

  const unique = []
  for (const event of EVENTS) {
    if (types.indexOf(event.type) !== -1) unique.push(event.type)
  }
  record.set("events", unique)
}

/**
 * Loads a webhook the signed-in person may change, using the collection's
 * own API rules: 404 when they can't see it, 403 when they can see it but
 * can't change it.
 */
function findManageable(e, id) {
  let hook
  try {
    hook = $app.findRecordById(WEBHOOKS, id)
  } catch (_) {
    throw new NotFoundError("Webhook not found.")
  }
  if (e.hasSuperuserAuth()) return hook
  const info = e.requestInfo()
  const collection = hook.collection()
  if (collection.viewRule === null || !$app.canAccessRecord(hook, info, collection.viewRule)) {
    throw new NotFoundError("Webhook not found.")
  }
  if (collection.updateRule === null || !$app.canAccessRecord(hook, info, collection.updateRule)) {
    throw new ForbiddenError("Only designers can change webhooks.")
  }
  return hook
}

function requestActor(e) {
  if (!e.auth) return null
  return e.hasSuperuserAuth()
    ? { type: "admin", id: e.auth.id }
    : { type: "user", id: e.auth.id, name: e.auth.getString("name") }
}

/** Sends a webhook.test event now and returns the logged delivery. */
function sendTest(e, hook) {
  const collection = $app.findCollectionByNameOrId(DELIVERIES)
  const delivery = new Record(collection)
  delivery.set("id", newRecordId(collection))
  delivery.set("webhook", hook.id)
  delivery.set("event", TEST_EVENT)
  delivery.set("status", "pending")
  delivery.set("attempts", 0)
  delivery.set(
    "payload",
    JSON.stringify({
      type: TEST_EVENT,
      timestamp: new Date().toISOString(),
      data: {
        webhook: { id: hook.id, name: hook.getString("name") },
        actor: requestActor(e),
        message: "Test event from Design Handoff. If you can read this, your endpoint works.",
      },
    }),
  )
  attempt($app, hook, delivery, false)
  return delivery
}

/** Sends an existing delivery again now, with the same id and body. */
function resend(delivery, hook) {
  attempt($app, hook, delivery, false)
  return delivery
}

function rotateSecret(hook) {
  hook.set("secret", generateSecret())
  $app.save(hook)
  return hook
}

function catalog() {
  return {
    events: EVENTS.map((event) => ({
      type: event.type,
      group: event.group,
      description: event.description,
      adminOnly: !!event.adminOnly,
    })),
    appUrl: appUrl(),
    maxAttempts: MAX_ATTEMPTS,
    keepDays: KEEP_DAYS,
  }
}

module.exports = {
  RESOURCES,
  EVENTS,
  withActor,
  queueEvent,
  whileDeleting,
  prepareEventSafely,
  saveDeliveriesSafely,
  runWorker,
  wake,
  cleanup,
  validateWebhook,
  findManageable,
  sendTest,
  resend,
  rotateSecret,
  catalog,
  // exported for tests
  sign,
  generateSecret,
}
