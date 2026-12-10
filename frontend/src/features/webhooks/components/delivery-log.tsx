import { useState } from "react"
import { format } from "date-fns"
import { Copy, RotateCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { resendDelivery } from "@/lib/api"
import { copyToClipboard } from "@/lib/clipboard"
import { toast } from "@/lib/toast"
import type { WebhookDelivery } from "@/lib/types"
import { errorMessage, parsePbDate, responseSummary, timeAgo } from "../lib"
import { DeliveryStatusBadge } from "./delivery-status-badge"

export function DeliveryLog({
  deliveries,
  isLoading,
  maxAttempts,
  keepDays,
  canManage,
  onChanged,
}: {
  deliveries: WebhookDelivery[] | undefined
  isLoading: boolean
  maxAttempts: number
  keepDays: number
  canManage: boolean
  onChanged: () => void
}) {
  const [openId, setOpenId] = useState<string | null>(null)
  const open = deliveries?.find((d) => d.id === openId) ?? null

  return (
    <section
      className="flex flex-col gap-3"
      aria-labelledby="deliveries-heading"
    >
      <div className="flex flex-col gap-1">
        <h2 id="deliveries-heading" className="text-base font-semibold">
          Recent deliveries
        </h2>
        <p className="text-sm text-muted-foreground">
          Failed deliveries are retried up to {maxAttempts} times over about 2
          days. History is kept for {keepDays} days.
        </p>
      </div>

      {isLoading && !deliveries ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : !deliveries?.length ? (
        <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
          No deliveries yet. Send a test event, or wait for something to change.
        </p>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Event</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden sm:table-cell">Response</TableHead>
                <TableHead className="text-right">When</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {deliveries.map((delivery) => (
                <TableRow
                  key={delivery.id}
                  className="cursor-pointer"
                  onClick={() => setOpenId(delivery.id)}
                >
                  <TableCell className="max-w-[12rem] truncate">
                    {/* The button makes each row reachable by keyboard. */}
                    <button
                      type="button"
                      className="font-mono text-xs underline-offset-4 outline-none hover:underline focus-visible:underline"
                      onClick={(e) => {
                        e.stopPropagation()
                        setOpenId(delivery.id)
                      }}
                    >
                      {delivery.event}
                    </button>
                  </TableCell>
                  <TableCell>
                    <DeliveryStatusBadge delivery={delivery} />
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground tabular-nums sm:table-cell">
                    {responseSummary(delivery)}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap text-muted-foreground">
                    <time
                      dateTime={delivery.created}
                      title={formatFull(delivery.created)}
                    >
                      {timeAgo(delivery.created)}
                    </time>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Sheet open={!!open} onOpenChange={(value) => !value && setOpenId(null)}>
        <SheetContent className="w-full gap-0 sm:max-w-xl">
          {open && (
            <DeliveryDetail
              delivery={open}
              maxAttempts={maxAttempts}
              canManage={canManage}
              onChanged={onChanged}
            />
          )}
        </SheetContent>
      </Sheet>
    </section>
  )
}

function isPast(value: string): boolean {
  const date = parsePbDate(value)
  return !!date && date.getTime() <= Date.now()
}

function formatFull(value: string): string {
  const date = parsePbDate(value)
  return date ? format(date, "d MMM yyyy, HH:mm:ss") : ""
}

function DeliveryDetail({
  delivery,
  maxAttempts,
  canManage,
  onChanged,
}: {
  delivery: WebhookDelivery
  maxAttempts: number
  canManage: boolean
  onChanged: () => void
}) {
  const [resending, setResending] = useState(false)
  const body = JSON.stringify(delivery.payload, null, 2)
  const retryAt = delivery.status === "pending" && delivery.next_attempt_at

  async function resend() {
    setResending(true)
    try {
      const result = await resendDelivery(delivery.id)
      if (result.status === "succeeded") toast.success("Delivered")
      else toast.error("Delivery failed", responseSummary(result))
      onChanged()
    } catch (err) {
      toast.error("Couldn't resend", errorMessage(err, ""))
    } finally {
      setResending(false)
    }
  }

  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle className="font-mono text-sm">{delivery.event}</SheetTitle>
        <SheetDescription>
          {formatFull(delivery.created)} · webhook-id{" "}
          <span className="font-mono text-xs">{delivery.id}</span>
        </SheetDescription>
      </SheetHeader>

      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Status</dt>
          <dd>
            <DeliveryStatusBadge delivery={delivery} />
          </dd>
          <dt className="text-muted-foreground">Attempts</dt>
          <dd className="tabular-nums">
            {delivery.attempts} of {maxAttempts}
          </dd>
          {retryAt && (
            <>
              <dt className="text-muted-foreground">Next attempt</dt>
              <dd>
                {isPast(delivery.next_attempt_at) ? (
                  "Due now"
                ) : (
                  <time
                    dateTime={delivery.next_attempt_at}
                    title={formatFull(delivery.next_attempt_at)}
                  >
                    {timeAgo(delivery.next_attempt_at)}
                  </time>
                )}
              </dd>
            </>
          )}
          <dt className="text-muted-foreground">Response</dt>
          <dd className="tabular-nums">{responseSummary(delivery)}</dd>
          {delivery.error && (
            <>
              <dt className="text-muted-foreground">Error</dt>
              <dd className="break-words text-destructive">{delivery.error}</dd>
            </>
          )}
        </dl>

        {delivery.response_body && (
          <CodeBlock label="Response body" text={delivery.response_body} />
        )}
        <CodeBlock label="Request body" text={body} copyable />
      </div>

      {canManage && (
        <SheetFooter className="border-t">
          <Button
            onClick={() => void resend()}
            disabled={resending}
            className="w-fit"
          >
            <RotateCw className="size-4" />
            {resending ? "Sending…" : "Resend now"}
          </Button>
        </SheetFooter>
      )}
    </>
  )
}

function CodeBlock({
  label,
  text,
  copyable,
}: {
  label: string
  text: string
  copyable?: boolean
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{label}</h3>
        {copyable && (
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              if (await copyToClipboard(text)) toast.success("Copied")
              else toast.error("Couldn't copy")
            }}
          >
            <Copy className="size-4" />
            Copy
          </Button>
        )}
      </div>
      <pre className="max-h-96 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap">
        {text}
      </pre>
    </div>
  )
}
