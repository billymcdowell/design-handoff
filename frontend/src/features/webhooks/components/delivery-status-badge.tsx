import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import type { WebhookDelivery } from "@/lib/types"
import { deliveryState } from "../lib"

const DOT = {
  succeeded: "bg-emerald-500",
  retrying: "bg-amber-500",
  queued: "bg-muted-foreground",
  failed: "bg-destructive",
} as const

const LABEL = {
  succeeded: "Delivered",
  retrying: "Retrying",
  queued: "Queued",
  failed: "Failed",
} as const

export function DeliveryStatusBadge({
  delivery,
  className,
}: {
  delivery: Pick<WebhookDelivery, "status" | "attempts">
  className?: string
}) {
  const state = deliveryState(delivery)
  return (
    <Badge
      variant={state === "failed" ? "destructive" : "outline"}
      className={className}
    >
      <span aria-hidden className={cn("size-1.5 rounded-full", DOT[state])} />
      {LABEL[state]}
    </Badge>
  )
}
