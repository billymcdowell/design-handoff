import { copyToClipboard } from "@/lib/clipboard"
import { pb } from "@/lib/pocketbase"
import { toast } from "@/lib/toast"

/** PocketBase origin the MCP server should call (the SPA may run on another origin in dev). */
function apiOrigin(): string {
  return new URL(pb.baseURL, window.location.origin).origin
}

/** Expiry of the signed-in user's token, read from its JWT payload. */
function tokenExpiry(token: string): Date | null {
  try {
    const payload = JSON.parse(
      atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))
    )
    return typeof payload.exp === "number" ? new Date(payload.exp * 1000) : null
  } catch {
    return null
  }
}

/** Copy an MCP server config (see mcp/README.md) signed in as the current user. */
export async function copyMcpConfig(): Promise<boolean> {
  const token = pb.authStore.token
  const config = {
    mcpServers: {
      "design-handoff": {
        command: "npx",
        args: ["tsx", "/absolute/path/to/design-handoff/mcp/src/index.ts"],
        env: {
          DESIGN_HANDOFF_URL: apiOrigin(),
          DESIGN_HANDOFF_TOKEN: token,
        },
      },
    },
  }
  const ok = await copyToClipboard(JSON.stringify(config, null, 2))
  if (!ok) {
    toast.error("Failed to copy MCP config")
    return false
  }
  const expiry = tokenExpiry(token)
  toast.success(
    "MCP config copied",
    `Set the path to your mcp/ folder.${
      expiry
        ? ` The token expires ${expiry.toLocaleDateString("en-US", { month: "short", day: "numeric" })}.`
        : ""
    }`
  )
  return true
}
