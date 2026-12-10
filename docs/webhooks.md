# Webhooks

A webhook sends an HTTP `POST` with a JSON body to a URL you choose each time
something happens in Design Handoff, such as a frame being published or a
project being deleted. Point it at a webhook trigger in n8n, Zapier, Make, Power
Automate or your own service to start a flow.

## Set one up

1. Sign in to the web app as a designer, and open **Webhooks** in the
   sidebar.
2. Select **Add webhook**. Enter a name, the endpoint URL, and either **All
   events** or the event types you want.
3. On the webhook's page, select **Send test event**. The result shows straight
   away, and every delivery is listed under **Recent deliveries** with its
   request body and the endpoint's response.

Each webhook belongs to the person who made it, and only they see it. It only
receives records its owner could read through the API, so a webhook never shows
anyone more than they could already see. Developers can't create webhooks,
because a webhook makes the server send requests to any URL.

Admins don't sign in to the web app; they use PocketBase Admin (`/_/`). A
webhook created there under `webhooks`, with **owner** left empty, belongs to no
one. It receives every event, including the feedback and account events nobody
else can subscribe to. The server fills in its secret, and admins can manage
every webhook there too.

Links in payloads use PocketBase's **Application URL**. Set it in PocketBase
Admin → Settings to the address people use to open the app. The Webhooks page
warns you when it still points to localhost.

## Events

| Event | When it's sent |
| --- | --- |
| `project.created` | A project is created. |
| `project.updated` | A project is renamed, or its Figma link or frame count changes. |
| `project.deleted` | A project is deleted. Its sections and frames send their own deleted events. |
| `section.created` | A section is added to a project. |
| `section.updated` | A section is renamed or reordered. |
| `section.deleted` | A section is deleted. Its frames stay in the project. |
| `frame.created` | A frame is published from Figma. Each publish of a changed frame adds a version. |
| `frame.updated` | A frame version changes, for example when it moves to another section. |
| `frame.deleted` | A frame version is deleted. |
| `foundations.created` | Variables and styles are synced for the first time. |
| `foundations.updated` | Variables and styles are synced, or a source file is removed. |
| `foundations.deleted` | The foundations catalog is deleted. |
| `component_library.created` | Components are synced for the first time. |
| `component_library.updated` | Components are synced, or a source file is removed. |
| `component_library.deleted` | The components library is deleted. |
| `component.created` | A component is synced from Figma for the first time. |
| `component.updated` | A component or one of its variants changes. |
| `component.deleted` | A component is removed from the library. |
| `feedback.created` | Someone sends feedback about Design Handoff. Admin webhooks only. |
| `feedback.updated` | Feedback is edited in PocketBase Admin. Admin webhooks only. |
| `feedback.deleted` | Feedback is deleted. Admin webhooks only. |
| `user.created` | An account is created, including a first sign-in with Microsoft. Admin webhooks only. |
| `user.updated` | An account changes, for example its name or role. Admin webhooks only. |
| `user.deleted` | An account is deleted. Admin webhooks only. |

The list is also served, with the same descriptions, at
`GET /api/webhooks/catalog` to any signed-in user.

Layers and component variants don't send events of their own: a publish creates
hundreds of them. `frame.created` and `component.updated` cover them. The
plugin uploads a frame's layers just after the frame, so if your flow reads
layers through the API, give it a few seconds.

Saving a record without changing any value sends nothing.

## Payload

Every event has the same envelope, following the
[Standard Webhooks](https://www.standardwebhooks.com/) format:

```json
{
  "type": "frame.created",
  "timestamp": "2026-12-10T08:57:43.656Z",
  "data": {
    "collection": "frames",
    "action": "created",
    "record": {
      "id": "46wkkcharmqjtmd",
      "collectionName": "frames",
      "project": "vzkpqpyflqkit6q",
      "section": "ns85u6i6voobodl",
      "name": "Card form",
      "width": 390,
      "height": 844,
      "image": "frame_9av6si3wk7.png",
      "figma_url": "https://www.figma.com/design/…",
      "page_name": "Checkout",
      "created": "2026-12-10 08:57:43.655Z",
      "updated": "2026-12-10 08:57:43.655Z"
    },
    "project": { "id": "vzkpqpyflqkit6q", "name": "Checkout" },
    "section": { "id": "ns85u6i6voobodl", "name": "Payment" },
    "actor": { "type": "user", "id": "e7ifquvlszoidld", "name": "Dana Designer" },
    "links": {
      "app": "https://design.example.com/frame/46wkkcharmqjtmd?projectId=vzkpqpyflqkit6q",
      "api": "https://design.example.com/api/collections/frames/records/46wkkcharmqjtmd",
      "files": {
        "image": "https://design.example.com/api/files/frames000000001/46wkkcharmqjtmd/frame_9av6si3wk7.png"
      }
    }
  }
}
```

`data` holds:

| Field | Description |
| --- | --- |
| `collection`, `action` | The PocketBase collection, and `created`, `updated` or `deleted`. |
| `record` | The record as the API returns it. For deletes, the record as it was. `foundations` and `component_libraries` leave out their large `data` field. |
| `changed_fields` | Updates only: the fields that changed, e.g. `["section"]`. |
| `previous` | Updates only: the old value of each changed field (except `data` above). |
| `project`, `section` | Frames and sections: the parent's id and name, or `null`. |
| `summary` | Foundations and components library events: the history entry for this sync (tokens or components added, removed and changed), or `null` when there's no new entry. |
| `actor` | Who made the change: `{ "type": "user", "id", "name" }` or `{ "type": "admin", "id" }`. `null` when nobody made it directly, for example frames deleted along with their project. |
| `links` | `app`: the page in the web app. `api`: the record in the API. `files`: a URL per file field. All empty for deletes. |

User events include the account's `email`. Password hashes and tokens are never
sent.

The test event has `"type": "webhook.test"`, and its `data` holds the webhook's
`id` and `name`, the `actor` and a `message`.

## Verify requests

Each request has these headers:

| Header | Value |
| --- | --- |
| `webhook-id` | The delivery id. It stays the same when a delivery is retried, so use it to ignore duplicates. |
| `webhook-timestamp` | When this attempt was sent, in Unix seconds. |
| `webhook-signature` | `v1,` and a base64 HMAC-SHA256 signature. |
| `content-type` | `application/json` |
| `user-agent` | `Design-Handoff-Webhooks/1` |

The signature covers `{webhook-id}.{webhook-timestamp}.{body}`, signed with the
webhook's secret. Copy the secret (`whsec_…`) from the webhook's page. The
Standard Webhooks libraries check it for you, for example in Node:

```js
import { Webhook } from "standardwebhooks"

const wh = new Webhook(process.env.DESIGN_HANDOFF_WEBHOOK_SECRET)
// Throws unless the signature is valid and the timestamp is recent.
const event = wh.verify(rawBody, request.headers)
```

To check it yourself, base64-decode the part of the secret after `whsec_` and
use the bytes as the HMAC key:

```js
import { createHmac, timingSafeEqual } from "node:crypto"

const key = Buffer.from(secret.slice("whsec_".length), "base64")
const signed = `${headers["webhook-id"]}.${headers["webhook-timestamp"]}.${rawBody}`
const expected = "v1," + createHmac("sha256", key).update(signed).digest("base64")
const valid = headers["webhook-signature"]
  .split(" ")
  .some((sig) => sig.length === expected.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expected)))
```

Use the raw body exactly as received: parsing and re-serialising the JSON
changes the bytes. Reject timestamps more than a few minutes old.

**Rotate secret** on the webhook's page replaces the secret at once.

## Delivery

- Events are saved in the same database transaction as the change, so an event
  is sent only if the change was saved, and it isn't lost when the server
  restarts.
- A background worker sends new events within about a second. Right after the
  server starts, the first events wait for the worker's first run, which can
  take up to a minute.
- A response with a 2xx status counts as delivered. Anything else, or no
  response within 10 seconds, is a failure. Redirects are followed.
- A failed delivery is retried after 1 minute, 5 minutes, 30 minutes, 2 hours,
  6 hours, 12 hours and 24 hours: 8 attempts over about 2 days. Then it's marked
  failed. **Resend now** in a delivery's details sends it again at any time.
- Delivery is at least once, and order isn't guaranteed, especially across
  retries. Use `webhook-id` to skip duplicates and `timestamp` to order events.
- A paused webhook queues no new events. Deliveries already queued wait until
  it's resumed.
- Delivered and failed deliveries are deleted after 30 days. The first 2,000
  characters of each response body are kept for debugging.

## API

Webhooks are records in the `webhooks` collection, so the usual
`/api/collections/webhooks/records` endpoints work, with the same rules as the
web app. Designers must set `owner` to their own id. The server generates
`secret` and ignores or rejects other values.

| Route | What it does |
| --- | --- |
| `GET /api/webhooks/catalog` | The event list, the Application URL and the retry settings. |
| `POST /api/webhooks/{id}/test` | Sends a `webhook.test` event now and returns the delivery. |
| `POST /api/webhooks/{id}/rotate-secret` | Replaces the secret and returns the webhook. |
| `POST /api/webhooks/deliveries/{id}/resend` | Sends a delivery again now and returns it. |

Deliveries are readable at `/api/collections/webhook_deliveries/records` by the
webhook's owner. Only the server writes them.

The code is in [`backend/pb_hooks/lib/webhooks.js`](../backend/pb_hooks/lib/webhooks.js)
and [`backend/pb_hooks/webhooks.pb.js`](../backend/pb_hooks/webhooks.pb.js), and
the tests in [`backend/tests/webhooks.test.mjs`](../backend/tests/webhooks.test.mjs).
