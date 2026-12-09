import { pb } from "@/lib/pocketbase"
import type { User } from "@/lib/types"

/** How long a new MCP token lasts. */
export const MCP_TOKEN_DAYS = 90

/** PocketBase origin the MCP server should call (the SPA may run on another origin in dev). */
function apiOrigin(): string {
  return new URL(pb.baseURL, window.location.origin).origin
}

/**
 * Create a long-lived token for the MCP server and build its config (see
 * mcp/README.md). The token reads with the signed-in user's permissions.
 */
export async function createMcpConfig(): Promise<{ config: string; expires: Date }> {
  const { token, expires } = await pb.send<{ token: string; expires: string }>(
    "/api/design-handoff/mcp-token",
    { method: "POST", body: { days: MCP_TOKEN_DAYS } },
  )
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
  return { config: JSON.stringify(config, null, 2), expires: new Date(expires) }
}

/**
 * Sign out everywhere: every MCP token, plugin sign-in and other session
 * stops working. This browser gets a fresh session.
 */
export async function revokeAllTokens(): Promise<void> {
  const auth = await pb.send<{ token: string; record: User }>(
    "/api/design-handoff/revoke-tokens",
    { method: "POST" },
  )
  pb.authStore.save(auth.token, auth.record)
}
