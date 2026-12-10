import { useEffect, useState } from "react"
import { Link, useNavigate, useParams } from "react-router"
import { ArrowLeft, MoreVertical, Send } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { DeleteWebhookDialog } from "@/features/webhooks/components/delete-webhook-dialog"
import { DeliveryLog } from "@/features/webhooks/components/delivery-log"
import { SigningSecret } from "@/features/webhooks/components/signing-secret"
import { WebhookFormDialog } from "@/features/webhooks/components/webhook-form-dialog"
import {
  runTestEvent,
  togglePaused,
  useWebhook,
  useWebhookCatalog,
  useWebhookDeliveries,
} from "@/features/webhooks/lib"
import { subscribeToDeliveries } from "@/lib/api"
import type { Webhook } from "@/lib/types"
import { useAuth } from "@/providers/auth-provider"

export default function WebhookDetailPage() {
  const { webhookId } = useParams<{ webhookId: string }>()
  const navigate = useNavigate()
  const { canManage } = useAuth()
  const { data: catalog } = useWebhookCatalog()
  const webhookState = useWebhook(webhookId)
  const deliveriesState = useWebhookDeliveries(webhookId)
  const refetchDeliveries = deliveriesState.refetch
  // Saves made on this page show at once, without waiting for a refetch.
  const [override, setOverride] = useState<Webhook | null>(null)
  const webhook = override?.id === webhookId ? override : webhookState.data
  const [editOpen, setEditOpen] = useState(false)
  const [deleting, setDeleting] = useState<Webhook | null>(null)
  const [testing, setTesting] = useState(false)

  // Show new deliveries and retries as they happen.
  useEffect(() => {
    if (!webhookId) return
    let unsubscribe: (() => void) | undefined
    let cancelled = false
    subscribeToDeliveries(webhookId, refetchDeliveries)
      .then((fn) => {
        if (cancelled) fn()
        else unsubscribe = fn
      })
      .catch(() => {
        /* realtime is a nicety; Send test still refreshes the list */
      })
    return () => {
      cancelled = true
      unsubscribe?.()
    }
  }, [webhookId, refetchDeliveries])

  const backLink = (
    <Button
      variant="ghost"
      size="sm"
      className="w-fit"
      render={<Link to="/webhooks" />}
    >
      <ArrowLeft className="size-4" />
      Webhooks
    </Button>
  )

  if (webhookState.isLoading && !webhook) {
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
        {backLink}
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-96 max-w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  }

  if (!webhook) {
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
        {backLink}
        <p className="text-sm text-muted-foreground">
          This webhook doesn't exist, or it belongs to someone else.
        </p>
      </div>
    )
  }

  async function sendTest() {
    if (!webhook) return
    setTesting(true)
    await runTestEvent(webhook)
    setTesting(false)
    refetchDeliveries()
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-8">
      <div className="flex flex-col gap-4">
        {backLink}
        <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold break-words">{webhook.name}</h1>
              {webhook.paused && <Badge variant="secondary">Paused</Badge>}
            </div>
            <p className="font-mono text-xs break-all text-muted-foreground">
              {webhook.url}
            </p>
            {!webhook.owner && (
              <p className="text-sm text-muted-foreground">
                Made by an admin, so it also receives feedback and account
                events.
              </p>
            )}
          </div>
          {canManage && (
            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="outline"
                onClick={() => void sendTest()}
                disabled={testing}
              >
                <Send className="size-4" />
                {testing ? "Sending…" : "Send test event"}
              </Button>
              <Button
                variant="outline"
                onClick={() => setEditOpen(true)}
                disabled={!catalog}
              >
                Edit
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="More actions"
                    >
                      <MoreVertical className="size-4" />
                    </Button>
                  }
                />
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onClick={async () => {
                      const updated = await togglePaused(webhook)
                      if (updated) setOverride(updated)
                    }}
                  >
                    {webhook.paused ? "Resume" : "Pause"}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => setDeleting(webhook)}
                  >
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        </header>
      </div>

      <section className="flex flex-col gap-3" aria-labelledby="events-heading">
        <h2 id="events-heading" className="text-base font-semibold">
          Events
        </h2>
        {webhook.all_events ? (
          <p className="text-sm">
            All events, including event types added later.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {(webhook.events ?? []).map((type) => (
              <li key={type}>
                <Badge
                  variant="outline"
                  className="font-mono"
                  title={
                    catalog?.events.find((e) => e.type === type)?.description
                  }
                >
                  {type}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </section>

      <SigningSecret
        webhook={webhook}
        canManage={canManage}
        onRotated={setOverride}
      />

      <DeliveryLog
        deliveries={deliveriesState.data}
        isLoading={deliveriesState.isLoading}
        maxAttempts={catalog?.maxAttempts ?? 8}
        keepDays={catalog?.keepDays ?? 30}
        canManage={canManage}
        onChanged={refetchDeliveries}
      />

      {catalog && (
        <WebhookFormDialog
          open={editOpen}
          onOpenChange={setEditOpen}
          webhook={webhook}
          events={catalog.events}
          onSaved={setOverride}
        />
      )}
      <DeleteWebhookDialog
        webhook={deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        onDeleted={() => navigate("/webhooks", { replace: true })}
      />
    </div>
  )
}
