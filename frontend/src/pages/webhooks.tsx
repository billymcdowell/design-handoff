import { useEffect, useState } from "react"
import { Link, useNavigate } from "react-router"
import {
  MoreVertical,
  Plus,
  TriangleAlert,
  Webhook as WebhookIcon,
} from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { DeleteWebhookDialog } from "@/features/webhooks/components/delete-webhook-dialog"
import { DeliveryStatusBadge } from "@/features/webhooks/components/delivery-status-badge"
import { WebhookFormDialog } from "@/features/webhooks/components/webhook-form-dialog"
import {
  eventSummary,
  runTestEvent,
  timeAgo,
  togglePaused,
  useWebhookCatalog,
  useWebhooks,
} from "@/features/webhooks/lib"
import { getLatestDeliveries } from "@/lib/api"
import type { Webhook, WebhookDelivery } from "@/lib/types"
import { useAuth } from "@/providers/auth-provider"

export default function WebhooksPage() {
  const { canManage } = useAuth()

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Webhooks</h1>
        <p className="text-sm text-pretty text-muted-foreground">
          Send events from Design Handoff to your own URL, such as a new frame
          being published, to start flows in tools like n8n, Zapier or Power
          Automate.
        </p>
      </div>
      {canManage ? (
        <WebhookList />
      ) : (
        <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
          Only designers and admins can set up webhooks. Ask one of them to add
          a webhook for you.
        </p>
      )}
    </div>
  )
}

function WebhookList() {
  const navigate = useNavigate()
  const { data: catalog } = useWebhookCatalog()
  const { data: webhooks, isLoading, refetch } = useWebhooks()
  const [latest, setLatest] = useState<Record<string, WebhookDelivery>>({})
  const [latestNonce, setLatestNonce] = useState(0)
  const [createOpen, setCreateOpen] = useState(false)
  const [editing, setEditing] = useState<Webhook | null>(null)
  const [deleting, setDeleting] = useState<Webhook | null>(null)

  useEffect(() => {
    if (!webhooks?.length) return
    let active = true
    getLatestDeliveries(webhooks.map((w) => w.id))
      .then((result) => active && setLatest(result))
      .catch(() => {
        /* the list still works without delivery status */
      })
    return () => {
      active = false
    }
  }, [webhooks, latestNonce])

  const addButton = (
    <Button onClick={() => setCreateOpen(true)} disabled={!catalog}>
      <Plus className="size-4" />
      Add webhook
    </Button>
  )

  return (
    <>
      {catalog && <AppUrlWarning appUrl={catalog.appUrl} />}

      {isLoading && !webhooks ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full rounded-lg" />
          ))}
        </div>
      ) : !webhooks?.length ? (
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <WebhookIcon />
            </EmptyMedia>
            <EmptyTitle>No webhooks yet</EmptyTitle>
            <EmptyDescription>
              Add a webhook to get a signed POST request each time something you
              care about changes.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>{addButton}</EmptyContent>
        </Empty>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex justify-end">{addButton}</div>
          <ul className="flex flex-col gap-2">
            {webhooks.map((webhook) => (
              <li key={webhook.id}>
                <WebhookRow
                  webhook={webhook}
                  latest={latest[webhook.id]}
                  onTest={async () => {
                    await runTestEvent(webhook)
                    setLatestNonce((n) => n + 1)
                  }}
                  onTogglePaused={async () => {
                    if (await togglePaused(webhook)) refetch()
                  }}
                  onEdit={() => setEditing(webhook)}
                  onDelete={() => setDeleting(webhook)}
                />
              </li>
            ))}
          </ul>
        </div>
      )}

      {catalog && (
        <>
          <WebhookFormDialog
            open={createOpen}
            onOpenChange={setCreateOpen}
            events={catalog.events}
            onSaved={(created) => navigate(`/webhooks/${created.id}`)}
          />
          <WebhookFormDialog
            open={!!editing}
            onOpenChange={(open) => !open && setEditing(null)}
            webhook={editing ?? undefined}
            events={catalog.events}
            onSaved={refetch}
          />
        </>
      )}
      <DeleteWebhookDialog
        webhook={deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        onDeleted={refetch}
      />
    </>
  )
}

function WebhookRow({
  webhook,
  latest,
  onTest,
  onTogglePaused,
  onEdit,
  onDelete,
}: {
  webhook: Webhook
  latest: WebhookDelivery | undefined
  onTest: () => void
  onTogglePaused: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  return (
    <Item variant="outline" className="relative hover:bg-muted/50">
      <ItemMedia variant="icon" className="hidden sm:flex">
        <WebhookIcon />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="w-full min-w-0">
          {/* Stretched link: the whole row opens the webhook. */}
          <Link
            to={`/webhooks/${webhook.id}`}
            className="truncate outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:underline"
          >
            {webhook.name}
          </Link>
          {webhook.paused && <Badge variant="secondary">Paused</Badge>}
        </ItemTitle>
        <ItemDescription className="truncate font-mono text-xs">
          {webhook.url}
        </ItemDescription>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>{eventSummary(webhook)}</span>
          {latest && (
            <>
              <span aria-hidden>·</span>
              <DeliveryStatusBadge delivery={latest} />
              <span>{timeAgo(latest.created)}</span>
            </>
          )}
        </div>
      </ItemContent>
      <ItemActions className="relative">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Actions for ${webhook.name}`}
              >
                <MoreVertical className="size-4" />
              </Button>
            }
          />
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onTest}>
              Send test event
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onTogglePaused}>
              {webhook.paused ? "Resume" : "Pause"}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onEdit}>Edit</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </ItemActions>
    </Item>
  )
}

/**
 * Payload links use PocketBase's Application URL, which defaults to
 * localhost. Warn when the app is clearly served from somewhere else.
 */
function AppUrlWarning({ appUrl }: { appUrl: string }) {
  let host = ""
  try {
    host = new URL(appUrl).hostname
  } catch {
    /* treat an invalid URL as unset */
  }
  const isLocal = !host || host === "localhost" || host === "127.0.0.1"
  const servedLocally = ["localhost", "127.0.0.1"].includes(
    window.location.hostname
  )
  if (!isLocal || servedLocally) return null

  return (
    <Alert>
      <TriangleAlert />
      <AlertTitle>
        Links in webhook events point to {appUrl || "an empty address"}
      </AlertTitle>
      <AlertDescription>
        An admin can fix this in PocketBase Admin → Settings → Application URL.
        Set it to {window.location.origin}.
      </AlertDescription>
    </Alert>
  )
}
