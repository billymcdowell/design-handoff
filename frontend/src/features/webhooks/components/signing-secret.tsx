import { useState } from "react"
import { Copy, Eye, EyeOff } from "lucide-react"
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
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { rotateWebhookSecret } from "@/lib/api"
import { copyToClipboard } from "@/lib/clipboard"
import { toast } from "@/lib/toast"
import type { Webhook } from "@/lib/types"
import { errorMessage } from "../lib"

export function SigningSecret({
  webhook,
  canManage,
  onRotated,
}: {
  webhook: Webhook
  canManage: boolean
  onRotated: (webhook: Webhook) => void
}) {
  const [shown, setShown] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [rotating, setRotating] = useState(false)

  async function copy() {
    if (await copyToClipboard(webhook.secret)) toast.success("Secret copied")
    else toast.error("Couldn't copy the secret")
  }

  async function rotate() {
    setRotating(true)
    try {
      const updated = await rotateWebhookSecret(webhook.id)
      setShown(true)
      setConfirmOpen(false)
      toast.success(
        "Secret rotated",
        "Update your endpoint with the new secret."
      )
      onRotated(updated)
    } catch (err) {
      toast.error("Couldn't rotate the secret", errorMessage(err, ""))
    } finally {
      setRotating(false)
    }
  }

  return (
    <section
      className="flex flex-col gap-3"
      aria-labelledby="signing-secret-heading"
    >
      <div className="flex flex-col gap-1">
        <h2 id="signing-secret-heading" className="text-base font-semibold">
          Signing secret
        </h2>
        <p className="text-sm text-muted-foreground">
          Use it to check the{" "}
          <code className="font-mono text-xs">webhook-signature</code> header,
          so your endpoint knows a request came from Design Handoff. Signatures
          follow the{" "}
          <a
            href="https://www.standardwebhooks.com/"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4 hover:text-foreground"
          >
            Standard Webhooks
          </a>{" "}
          spec, which has libraries for most languages.
        </p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <InputGroup className="sm:max-w-md">
          <InputGroupInput
            readOnly
            aria-label="Signing secret"
            value={shown ? webhook.secret : "whsec_" + "•".repeat(24)}
            className="font-mono text-xs"
            onFocus={(e) => shown && e.currentTarget.select()}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              size="icon-xs"
              aria-label={shown ? "Hide secret" : "Show secret"}
              onClick={() => setShown((v) => !v)}
            >
              {shown ? <EyeOff /> : <Eye />}
            </InputGroupButton>
            <InputGroupButton
              size="icon-xs"
              aria-label="Copy secret"
              onClick={() => void copy()}
            >
              <Copy />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        {canManage && (
          <Button
            variant="outline"
            size="sm"
            className="w-fit"
            onClick={() => setConfirmOpen(true)}
          >
            Rotate secret
          </Button>
        )}
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rotate the signing secret?</AlertDialogTitle>
            <AlertDialogDescription>
              Requests are signed with the new secret straight away. Until you
              update your endpoint, it will reject them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={rotating}
              onClick={(e) => {
                e.preventDefault()
                void rotate()
              }}
            >
              {rotating ? "Rotating…" : "Rotate secret"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
