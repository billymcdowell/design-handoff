import { ClientResponseError } from "pocketbase"
import { formatDistanceToNowStrict } from "date-fns"
import { useAsync } from "@/hooks/data"
import {
  getWebhook,
  getWebhookCatalog,
  listWebhookDeliveries,
  listWebhooks,
  sendTestEvent,
  updateWebhook,
} from "@/lib/api"
import { toast } from "@/lib/toast"
import type { Webhook, WebhookCatalog, WebhookDelivery } from "@/lib/types"

export function useWebhookCatalog() {
  return useAsync<WebhookCatalog>(getWebhookCatalog, "webhook-catalog")
}

export function useWebhooks() {
  return useAsync<Webhook[]>(listWebhooks, "webhooks")
}

export function useWebhook(id?: string) {
  return useAsync<Webhook>(() => getWebhook(id!), `webhook:${id}`, !!id)
}

export function useWebhookDeliveries(id?: string) {
  return useAsync<WebhookDelivery[]>(
    () => listWebhookDeliveries(id!),
    `webhook-deliveries:${id}`,
    !!id
  )
}

/** PocketBase dates look like "2026-12-10 08:49:52.573Z"; Safari needs the "T". */
export function parsePbDate(value: string): Date | null {
  if (!value) return null
  const date = new Date(value.replace(" ", "T"))
  return Number.isNaN(date.getTime()) ? null : date
}

/** "just now", "5 minutes ago", "in 2 hours". */
export function timeAgo(value: string): string {
  const date = parsePbDate(value)
  if (!date) return ""
  if (Math.abs(Date.now() - date.getTime()) < 45_000) return "just now"
  return formatDistanceToNowStrict(date, { addSuffix: true })
}

export function eventSummary(webhook: Webhook): string {
  if (webhook.all_events) return "All events"
  const count = webhook.events?.length ?? 0
  return count === 1 ? webhook.events![0] : `${count} events`
}

/** Field messages from a PocketBase 400, e.g. { url: "Enter a URL that…" }. */
export function fieldErrors(err: unknown): Record<string, string> {
  if (!(err instanceof ClientResponseError)) return {}
  const data = (err.response?.data ?? {}) as Record<
    string,
    { message?: string }
  >
  const out: Record<string, string> = {}
  for (const [field, value] of Object.entries(data)) {
    if (value?.message) out[field] = value.message
  }
  return out
}

export function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ClientResponseError && err.response?.message)
    return err.response.message
  return fallback
}

export type DeliveryState = "succeeded" | "retrying" | "queued" | "failed"

export function deliveryState(
  delivery: Pick<WebhookDelivery, "status" | "attempts">
): DeliveryState {
  if (delivery.status === "pending")
    return delivery.attempts > 0 ? "retrying" : "queued"
  return delivery.status
}

/** "200 · 84 ms", or why there was no response. */
export function responseSummary(delivery: WebhookDelivery): string {
  if (delivery.attempts === 0) return "Not sent yet"
  if (!delivery.response_status) return "No response"
  return `${delivery.response_status} · ${delivery.duration_ms} ms`
}

/** Sends a test event and reports the result in a toast. */
export async function runTestEvent(
  webhook: Webhook
): Promise<WebhookDelivery | null> {
  try {
    const delivery = await sendTestEvent(webhook.id)
    if (delivery.status === "succeeded")
      toast.success("Test event delivered", responseSummary(delivery))
    else
      toast.error(
        "Test event failed",
        delivery.error || responseSummary(delivery)
      )
    return delivery
  } catch (err) {
    toast.error("Couldn't send a test event", errorMessage(err, ""))
    return null
  }
}

export async function togglePaused(webhook: Webhook): Promise<Webhook | null> {
  try {
    const updated = await updateWebhook(webhook.id, { paused: !webhook.paused })
    toast.success(updated.paused ? "Webhook paused" : "Webhook resumed")
    return updated
  } catch (err) {
    toast.error("Couldn't update the webhook", errorMessage(err, ""))
    return null
  }
}
