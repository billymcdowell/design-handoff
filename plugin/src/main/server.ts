// ─── Which Design Handoff server the plugin talks to ──────────────────────
// Chosen at runtime on the sign-in screen and kept in clientStorage, so a
// single plugin build works with every self-hosted install.

import {
  LEGACY_STORAGE_KEY_TOKEN,
  PRESET_APP_URL,
  PRESET_SERVER_URL,
  STORAGE_KEY_SERVER,
  STORAGE_KEY_TOKEN,
} from "../constants"
import type { ServerInfo } from "../messages"

let current: string | null = null

/** Base URL of the current server, e.g. https://handoff.example.com */
export function apiBase(): string {
  if (!current) throw new Error("Choose your Design Handoff server first.")
  return current
}

/** Origin of the web app: share links and the sign-in page. */
export function appOrigin(): string {
  const base = apiBase()
  return PRESET_APP_URL && base === PRESET_SERVER_URL ? PRESET_APP_URL : base
}

/**
 * Accepts "handoff.example.com", "https://handoff.example.com/projects/x" and
 * so on, and returns the origin. Localhost defaults to http, anything else to
 * https.
 */
export function normalizeServerUrl(input: string): string | null {
  let value = input.trim()
  if (!value) return null
  if (!/^https?:\/\//i.test(value)) {
    const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(value)
    value = `${local ? "http" : "https"}://${value}`
  }
  const match = /^(https?):\/\/([^/?#\s]+)/i.exec(value)
  if (!match) return null
  return `${match[1].toLowerCase()}://${match[2].toLowerCase()}`
}

/** Checks that `url` runs Design Handoff and reports its sign-in options. */
export async function checkServer(url: string): Promise<{ ok: true; info: ServerInfo } | { ok: false; error: string }> {
  let res: Response
  try {
    res = await fetch(`${url}/api/design-handoff/info`)
  } catch {
    return { ok: false, error: `Can't reach ${url}. Check the address and your connection.` }
  }
  if (!res.ok) {
    return {
      ok: false,
      error: `${url} isn't a Design Handoff server, or runs an older version than this plugin.`,
    }
  }

  let microsoft = false
  let password = true
  try {
    const methodsRes = await fetch(`${url}/api/collections/users/auth-methods`)
    if (methodsRes.ok) {
      const methods = (await methodsRes.json()) as {
        password?: { enabled?: boolean }
        oauth2?: { enabled?: boolean; providers?: Array<{ name?: string }> }
      }
      password = methods.password?.enabled !== false
      microsoft =
        methods.oauth2?.enabled !== false &&
        (methods.oauth2?.providers ?? []).some((p) => p.name === "microsoft")
    }
  } catch {
    /* keep defaults */
  }
  return { ok: true, info: { url, microsoft, password } }
}

// ── Storage ─────────────────────────────────────────────────────────────────

/** Loads the saved server and makes it current. Moves the pre-runtime-URL token over. */
export async function loadServer(): Promise<string | null> {
  let saved = (await figma.clientStorage.getAsync(STORAGE_KEY_SERVER)) as string | undefined
  const legacyToken = (await figma.clientStorage.getAsync(LEGACY_STORAGE_KEY_TOKEN)) as string | undefined
  if (legacyToken) {
    if (!saved && PRESET_SERVER_URL) {
      saved = PRESET_SERVER_URL
      await figma.clientStorage.setAsync(STORAGE_KEY_SERVER, saved)
      await figma.clientStorage.setAsync(STORAGE_KEY_TOKEN, legacyToken)
    }
    await figma.clientStorage.deleteAsync(LEGACY_STORAGE_KEY_TOKEN)
  }
  current = saved || null
  return current
}

/** Switches server. The token belongs to the old server, so it is dropped. */
export async function saveServer(url: string | null): Promise<void> {
  current = url
  if (url) await figma.clientStorage.setAsync(STORAGE_KEY_SERVER, url)
  else await figma.clientStorage.deleteAsync(STORAGE_KEY_SERVER)
  await saveToken(null)
}

export async function loadToken(): Promise<string | null> {
  const token = (await figma.clientStorage.getAsync(STORAGE_KEY_TOKEN)) as string | undefined
  return token || null
}

export async function saveToken(token: string | null): Promise<void> {
  if (token) await figma.clientStorage.setAsync(STORAGE_KEY_TOKEN, token)
  else await figma.clientStorage.deleteAsync(STORAGE_KEY_TOKEN)
}
