/// <reference path="../pb_data/types.d.ts" />
// Webhooks: POST a signed JSON event to subscribed URLs whenever a project,
// section, frame, foundations, component, feedback or account record changes.
// The logic lives in lib/webhooks.js; docs/webhooks.md describes the payloads.
//
// Handlers can't see this file's top-level variables (each runs in its own
// scope), so every handler requires the module itself. The collection list
// below is only read while the hooks are registered.

const WEBHOOK_SOURCES = Object.keys(require(`${__hooks}/lib/webhooks.js`).RESOURCES)

// Remember who made each API change, for the event's `actor`.
onRecordCreateRequest((e) => require(`${__hooks}/lib/webhooks.js`).withActor(e), ...WEBHOOK_SOURCES)
onRecordUpdateRequest((e) => require(`${__hooks}/lib/webhooks.js`).withActor(e), ...WEBHOOK_SOURCES)
onRecordDeleteRequest((e) => require(`${__hooks}/lib/webhooks.js`).withActor(e), ...WEBHOOK_SOURCES)

// Queue events in the same transaction as the change. These are model hooks,
// so they also catch cascade deletes and changes made by other hooks.
onRecordCreate((e) => {
  e.next()
  require(`${__hooks}/lib/webhooks.js`).queueEvent(e.app, e.record, "created")
}, ...WEBHOOK_SOURCES)

onRecordUpdate((e) => {
  e.next()
  require(`${__hooks}/lib/webhooks.js`).queueEvent(e.app, e.record, "updated")
}, ...WEBHOOK_SOURCES)

onRecordDelete((e) => {
  const webhooks = require(`${__hooks}/lib/webhooks.js`)
  // Build the event while the row still exists, for access checks and lookups.
  const prepared = webhooks.prepareEventSafely(e.app, e.record, "deleted")
  webhooks.whileDeleting(e.record, () => e.next())
  webhooks.saveDeliveriesSafely(e.app, prepared)
}, ...WEBHOOK_SOURCES)

// A delivery was committed: let the worker send it now.
onRecordAfterCreateSuccess((e) => {
  require(`${__hooks}/lib/webhooks.js`).wake()
  e.next()
}, "webhook_deliveries")

onRecordCreateRequest((e) => {
  require(`${__hooks}/lib/webhooks.js`).validateWebhook(e, true)
  e.next()
}, "webhooks")

onRecordUpdateRequest((e) => {
  require(`${__hooks}/lib/webhooks.js`).validateWebhook(e, false)
  e.next()
}, "webhooks")

routerAdd(
  "GET",
  "/api/webhooks/catalog",
  (e) => e.json(200, require(`${__hooks}/lib/webhooks.js`).catalog()),
  $apis.requireAuth(),
)

routerAdd(
  "POST",
  "/api/webhooks/{id}/test",
  (e) => {
    const webhooks = require(`${__hooks}/lib/webhooks.js`)
    const hook = webhooks.findManageable(e, e.request.pathValue("id"))
    return e.json(200, webhooks.sendTest(e, hook))
  },
  $apis.requireAuth(),
)

routerAdd(
  "POST",
  "/api/webhooks/{id}/rotate-secret",
  (e) => {
    const webhooks = require(`${__hooks}/lib/webhooks.js`)
    const hook = webhooks.findManageable(e, e.request.pathValue("id"))
    return e.json(200, webhooks.rotateSecret(hook))
  },
  $apis.requireAuth(),
)

routerAdd(
  "POST",
  "/api/webhooks/deliveries/{id}/resend",
  (e) => {
    const webhooks = require(`${__hooks}/lib/webhooks.js`)
    let delivery
    try {
      delivery = $app.findRecordById("webhook_deliveries", e.request.pathValue("id"))
    } catch (_) {
      throw new NotFoundError("Delivery not found.")
    }
    const hook = webhooks.findManageable(e, delivery.getString("webhook"))
    return e.json(200, webhooks.resend(delivery, hook))
  },
  $apis.requireAuth(),
)

// The worker polls for most of each minute; see runWorker().
cronAdd("webhooks_worker", "* * * * *", () => {
  require(`${__hooks}/lib/webhooks.js`).runWorker(57 * 1000)
})

cronAdd("webhooks_cleanup", "20 3 * * *", () => {
  require(`${__hooks}/lib/webhooks.js`).cleanup()
})
