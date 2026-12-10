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
import { Textarea } from "@/components/ui/textarea"
import { copyToClipboard } from "@/lib/clipboard"
import { createMcpConfig, MCP_TOKEN_DAYS, revokeAllTokens } from "@/lib/mcp-config"
import { toast } from "@/lib/toast"

/** Connect an AI assistant (Cursor, Claude) through the MCP server, or revoke its tokens. */
export function McpDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <McpDialogBody onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function McpDialogBody({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState<"create" | "revoke" | null>(null)
  const [confirmRevoke, setConfirmRevoke] = useState(false)
  const [created, setCreated] = useState<{ config: string; expires: Date } | null>(null)

  async function copy(config: string, { quiet = false } = {}) {
    if (await copyToClipboard(config)) toast.success("MCP config copied")
    else if (!quiet) toast.error("Couldn't copy", "Select the config and copy it yourself.")
  }

  async function handleCreate() {
    setBusy("create")
    try {
      const result = await createMcpConfig()
      setCreated(result)
      // Browsers may refuse to copy this long after the click; the Copy
      // button below works either way.
      await copy(result.config, { quiet: true })
    } catch {
      toast.error("Couldn't create an MCP token")
    } finally {
      setBusy(null)
    }
  }

  async function handleRevoke() {
    setBusy("revoke")
    try {
      await revokeAllTokens()
      toast.success("Signed out everywhere", "Old MCP tokens and plugin sign-ins no longer work.")
      onDone()
    } catch {
      toast.error("Couldn't revoke tokens")
    } finally {
      setBusy(null)
      setConfirmRevoke(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Connect an AI assistant</DialogTitle>
        <DialogDescription>
          The MCP server lets Cursor or Claude read frame specs and design tokens. The
          config includes a token that reads with your permissions and lasts{" "}
          {MCP_TOKEN_DAYS} days. Treat it like a password.
        </DialogDescription>
      </DialogHeader>

      {created && (
        <div className="min-w-0 space-y-2">
          {/* Fixed sizing: the token is one long word and would otherwise
              widen the dialog past the screen. */}
          <Textarea
            readOnly
            aria-label="MCP config"
            className="field-sizing-fixed h-40 resize-none font-mono text-xs break-all md:text-xs"
            value={created.config}
            onFocus={(e) => e.currentTarget.select()}
          />
          <p className="text-muted-foreground text-xs">
            Paste it into your MCP settings and set the path to the mcp/ folder. The
            token works until{" "}
            {created.expires.toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
              year: "numeric",
            })}
            .
          </p>
        </div>
      )}

      <div className="text-muted-foreground space-y-2 py-2 text-sm">
        <p>
          If a token leaks, sign out everywhere. Every MCP token, Figma plugin sign-in
          and browser session stops working; this browser stays signed in.
        </p>
        {confirmRevoke && (
          <p className="text-destructive">
            You'll need to copy a new MCP config and sign in to the plugin again.
          </p>
        )}
      </div>

      <DialogFooter className="gap-2 sm:justify-between">
        {confirmRevoke ? (
          <Button
            variant="destructive"
            disabled={busy !== null}
            onClick={() => void handleRevoke()}
          >
            {busy === "revoke" ? "Signing out…" : "Yes, sign out everywhere"}
          </Button>
        ) : (
          <Button variant="outline" disabled={busy !== null} onClick={() => setConfirmRevoke(true)}>
            Sign out everywhere…
          </Button>
        )}
        {created ? (
          <Button onClick={() => void copy(created.config)}>Copy</Button>
        ) : (
          <Button disabled={busy !== null} onClick={() => void handleCreate()}>
            {busy === "create" ? "Creating token…" : "Create MCP config"}
          </Button>
        )}
      </DialogFooter>
    </>
  )
}
