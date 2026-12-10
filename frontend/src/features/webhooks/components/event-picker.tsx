import { useMemo } from "react"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import type { WebhookEventInfo } from "@/lib/types"

export type EventMode = "all" | "some"

/**
 * "All events", or a checklist of event types grouped by what they're about.
 * Admin-only groups (feedback, accounts) are hidden unless `showAdminEvents`.
 */
export function EventPicker({
  events,
  mode,
  selected,
  showAdminEvents,
  invalid,
  onModeChange,
  onSelectedChange,
}: {
  events: WebhookEventInfo[]
  mode: EventMode
  selected: string[]
  showAdminEvents: boolean
  invalid?: boolean
  onModeChange: (mode: EventMode) => void
  onSelectedChange: (selected: string[]) => void
}) {
  const groups = useMemo(() => {
    const byGroup = new Map<string, WebhookEventInfo[]>()
    for (const event of events) {
      if (event.adminOnly && !showAdminEvents) continue
      const list = byGroup.get(event.group) ?? []
      list.push(event)
      byGroup.set(event.group, list)
    }
    return [...byGroup.entries()]
  }, [events, showAdminEvents])

  const chosen = new Set(selected)

  function setMany(types: string[], on: boolean) {
    const next = new Set(chosen)
    for (const type of types) {
      if (on) next.add(type)
      else next.delete(type)
    }
    // Keep catalog order so the saved list reads predictably.
    onSelectedChange(events.map((e) => e.type).filter((type) => next.has(type)))
  }

  return (
    <div className="flex flex-col gap-3">
      <RadioGroup
        value={mode}
        onValueChange={(value) => onModeChange(value as EventMode)}
      >
        <FieldLabel htmlFor="webhook-events-all">
          <Field orientation="horizontal">
            <RadioGroupItem value="all" id="webhook-events-all" />
            <FieldContent>
              <FieldTitle>All events</FieldTitle>
              <FieldDescription>
                Includes event types added later.
              </FieldDescription>
            </FieldContent>
          </Field>
        </FieldLabel>
        <FieldLabel htmlFor="webhook-events-some">
          <Field orientation="horizontal">
            <RadioGroupItem value="some" id="webhook-events-some" />
            <FieldContent>
              <FieldTitle>Choose events</FieldTitle>
              <FieldDescription>
                Only the event types you tick.
              </FieldDescription>
            </FieldContent>
          </Field>
        </FieldLabel>
      </RadioGroup>

      {mode === "some" && (
        <div
          className="flex flex-col gap-4 rounded-lg border p-3 aria-invalid:border-destructive"
          aria-invalid={invalid || undefined}
          aria-label="Event types"
          role="group"
        >
          {groups.map(([group, groupEvents]) => {
            const types = groupEvents.map((e) => e.type)
            const count = types.filter((t) => chosen.has(t)).length
            const groupId = `webhook-group-${group.toLowerCase()}`
            return (
              <div key={group} className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id={groupId}
                    checked={count === types.length}
                    indeterminate={count > 0 && count < types.length}
                    onCheckedChange={(on) => setMany(types, !!on)}
                  />
                  <label htmlFor={groupId} className="text-sm font-medium">
                    {group}
                  </label>
                </div>
                <div className="flex flex-col gap-2 pl-6">
                  {groupEvents.map((event) => {
                    const id = `webhook-event-${event.type}`
                    return (
                      <Field key={event.type} orientation="horizontal">
                        <Checkbox
                          id={id}
                          checked={chosen.has(event.type)}
                          onCheckedChange={(on) => setMany([event.type], !!on)}
                        />
                        <FieldContent>
                          <FieldLabel
                            htmlFor={id}
                            className="font-mono text-xs"
                          >
                            {event.type}
                          </FieldLabel>
                          <FieldDescription className="text-xs">
                            {event.description}
                          </FieldDescription>
                        </FieldContent>
                      </Field>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
