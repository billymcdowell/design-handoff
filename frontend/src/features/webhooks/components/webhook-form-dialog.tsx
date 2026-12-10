import { useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldSet,
  FieldLegend,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { createWebhook, updateWebhook } from "@/lib/api"
import { isPocketBaseSuperuser } from "@/lib/auth"
import { toast } from "@/lib/toast"
import type { Webhook, WebhookEventInfo } from "@/lib/types"
import { useAuth } from "@/providers/auth-provider"
import { errorMessage, fieldErrors } from "../lib"
import { EventPicker, type EventMode } from "./event-picker"

export function WebhookFormDialog({
  open,
  onOpenChange,
  webhook,
  events,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Edit this webhook; create a new one when absent. */
  webhook?: Webhook
  events: WebhookEventInfo[]
  onSaved: (webhook: Webhook) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {/* Mounted only while open, so each opening starts from the saved values. */}
        <WebhookForm
          webhook={webhook}
          events={events}
          onCancel={() => onOpenChange(false)}
          onSaved={(saved) => {
            onOpenChange(false)
            onSaved(saved)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

function WebhookForm({
  webhook,
  events,
  onCancel,
  onSaved,
}: {
  webhook?: Webhook
  events: WebhookEventInfo[]
  onCancel: () => void
  onSaved: (webhook: Webhook) => void
}) {
  const { user } = useAuth()
  const isEdit = !!webhook
  const [name, setName] = useState(webhook?.name ?? "")
  const [url, setUrl] = useState(webhook?.url ?? "")
  const [mode, setMode] = useState<EventMode>(
    webhook && !webhook.all_events ? "some" : "all"
  )
  const [selected, setSelected] = useState<string[]>(webhook?.events ?? [])
  const [active, setActive] = useState(webhook ? !webhook.paused : true)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  // Only webhooks without an owner, which admins create, can receive
  // feedback and account events.
  const showAdminEvents = webhook ? !webhook.owner : isPocketBaseSuperuser(user)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (mode === "some" && selected.length === 0) {
      setErrors({ events: "Choose at least one event, or send all events." })
      return
    }
    setSaving(true)
    setErrors({})
    const input = {
      name: name.trim(),
      url: url.trim(),
      all_events: mode === "all",
      events: mode === "all" ? [] : selected,
      paused: !active,
    }
    try {
      const saved = isEdit
        ? await updateWebhook(webhook.id, input)
        : await createWebhook(input)
      toast.success(isEdit ? "Webhook saved" : "Webhook created")
      onSaved(saved)
    } catch (err) {
      const fields = fieldErrors(err)
      setErrors(fields)
      if (Object.keys(fields).length === 0) {
        toast.error(
          isEdit ? "Couldn't save the webhook" : "Couldn't create the webhook",
          errorMessage(err, "")
        )
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex min-h-0 flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{isEdit ? "Edit webhook" : "Add webhook"}</DialogTitle>
        <DialogDescription>
          Design Handoff sends a POST request with a JSON body to this URL each
          time one of the chosen events happens.
        </DialogDescription>
      </DialogHeader>

      <FieldGroup className="max-h-[60vh] overflow-y-auto px-0.5">
        <Field data-invalid={!!errors.name || undefined}>
          <FieldLabel htmlFor="webhook-name">Name</FieldLabel>
          <Input
            id="webhook-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Post new frames to #design"
            maxLength={100}
            required
            autoFocus
            aria-invalid={!!errors.name || undefined}
          />
          <FieldError>{errors.name}</FieldError>
        </Field>

        <Field data-invalid={!!errors.url || undefined}>
          <FieldLabel htmlFor="webhook-url">Endpoint URL</FieldLabel>
          <Input
            id="webhook-url"
            type="url"
            inputMode="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/hooks/design-handoff"
            required
            spellCheck={false}
            aria-invalid={!!errors.url || undefined}
          />
          <FieldDescription>
            For example a webhook trigger in n8n, Zapier, Make or Power
            Automate.
          </FieldDescription>
          <FieldError>{errors.url}</FieldError>
        </Field>

        <FieldSet data-invalid={!!errors.events || undefined}>
          <FieldLegend variant="label">Events</FieldLegend>
          <EventPicker
            events={events}
            mode={mode}
            selected={selected}
            showAdminEvents={showAdminEvents}
            invalid={!!errors.events}
            onModeChange={setMode}
            onSelectedChange={(next) => {
              setSelected(next)
              if (next.length) {
                setErrors((prev) => {
                  const rest = { ...prev }
                  delete rest.events
                  return rest
                })
              }
            }}
          />
          <FieldError>{errors.events}</FieldError>
        </FieldSet>

        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel htmlFor="webhook-active">Active</FieldLabel>
            <FieldDescription>
              Paused webhooks don't receive events.
            </FieldDescription>
          </FieldContent>
          <Switch
            id="webhook-active"
            checked={active}
            onCheckedChange={setActive}
          />
        </Field>
      </FieldGroup>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : isEdit ? "Save changes" : "Add webhook"}
        </Button>
      </DialogFooter>
    </form>
  )
}
