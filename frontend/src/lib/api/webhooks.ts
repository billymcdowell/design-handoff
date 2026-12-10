import { pb } from "../pocketbase"
import { isPocketBaseSuperuser } from "../auth"
import type { Webhook, WebhookCatalog, WebhookDelivery } from "../types"

// Webhooks are scoped by their API rules: designers see their own, and
// PocketBase Admins see all of them.

export async function getWebhookCatalog(): Promise<WebhookCatalog> {
  return pb.send<WebhookCatalog>("/api/webhooks/catalog", { method: "GET" })
}

export async function listWebhooks(): Promise<Webhook[]> {
  return pb
    .collection("webhooks")
    .getFullList<Webhook>({ sort: "-created", requestKey: null })
}

export async function getWebhook(id: string): Promise<Webhook> {
  return pb.collection("webhooks").getOne<Webhook>(id, { requestKey: null })
}

export interface WebhookInput {
  name: string
  url: string
  all_events: boolean
  events: string[]
  paused: boolean
}

export async function createWebhook(input: WebhookInput): Promise<Webhook> {
  const record = pb.authStore.record
  // Admin webhooks have no owner and receive every event.
  const owner = isPocketBaseSuperuser(record) ? "" : record?.id
  return pb.collection("webhooks").create<Webhook>({ ...input, owner })
}

export async function updateWebhook(
  id: string,
  input: Partial<WebhookInput>
): Promise<Webhook> {
  return pb.collection("webhooks").update<Webhook>(id, input)
}

export async function deleteWebhook(id: string): Promise<void> {
  await pb.collection("webhooks").delete(id)
}

export async function rotateWebhookSecret(id: string): Promise<Webhook> {
  return pb.send<Webhook>(
    `/api/webhooks/${encodeURIComponent(id)}/rotate-secret`,
    { method: "POST" }
  )
}

/** Sends a `webhook.test` event now and returns the logged delivery. */
export async function sendTestEvent(id: string): Promise<WebhookDelivery> {
  return pb.send<WebhookDelivery>(
    `/api/webhooks/${encodeURIComponent(id)}/test`,
    { method: "POST" }
  )
}

/** Sends a delivery again now, with the same webhook-id and body. */
export async function resendDelivery(id: string): Promise<WebhookDelivery> {
  return pb.send<WebhookDelivery>(
    `/api/webhooks/deliveries/${encodeURIComponent(id)}/resend`,
    {
      method: "POST",
    }
  )
}

export async function listWebhookDeliveries(
  webhookId: string,
  perPage = 50
): Promise<WebhookDelivery[]> {
  const result = await pb
    .collection("webhook_deliveries")
    .getList<WebhookDelivery>(1, perPage, {
      filter: pb.filter("webhook = {:id}", { id: webhookId }),
      sort: "-created",
      requestKey: null,
    })
  return result.items
}

/** The newest delivery of each webhook, for the list page. */
export async function getLatestDeliveries(
  webhookIds: string[]
): Promise<Record<string, WebhookDelivery>> {
  const entries = await Promise.all(
    webhookIds.map(
      async (id) => [id, (await listWebhookDeliveries(id, 1))[0]] as const
    )
  )
  const latest: Record<string, WebhookDelivery> = {}
  for (const [id, delivery] of entries) if (delivery) latest[id] = delivery
  return latest
}

/** Calls `onChange` whenever a delivery of this webhook is created or updated. Returns an unsubscribe function. */
export async function subscribeToDeliveries(
  webhookId: string,
  onChange: () => void
): Promise<() => void> {
  return pb.collection("webhook_deliveries").subscribe("*", onChange, {
    filter: pb.filter("webhook = {:id}", { id: webhookId }),
  })
}
