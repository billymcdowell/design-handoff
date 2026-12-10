import { useState } from "react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { deleteWebhook } from "@/lib/api"
import { toast } from "@/lib/toast"
import type { Webhook } from "@/lib/types"
import { errorMessage } from "../lib"

export function DeleteWebhookDialog({
  webhook,
  onOpenChange,
  onDeleted,
}: {
  /** Open while set. */
  webhook: Webhook | null
  onOpenChange: (open: boolean) => void
  onDeleted: () => void
}) {
  const [deleting, setDeleting] = useState(false)

  async function handleDelete() {
    if (!webhook) return
    setDeleting(true)
    try {
      await deleteWebhook(webhook.id)
      toast.success("Webhook deleted")
      onOpenChange(false)
      onDeleted()
    } catch (err) {
      toast.error("Couldn't delete the webhook", errorMessage(err, ""))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <AlertDialog open={!!webhook} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{webhook?.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            Design Handoff stops sending events to this URL and deletes its
            delivery history. This can't be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={deleting}
            onClick={(e) => {
              e.preventDefault()
              void handleDelete()
            }}
          >
            {deleting ? "Deleting…" : "Delete webhook"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
