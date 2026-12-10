import { pb } from "./pocketbase"

export const OAUTH_STORAGE_KEY = "design-handoff-oauth"
export const OAUTH_PROVIDER = "microsoft"

/** Kept in sessionStorage between /oauth/start (or /login) and /oauth/callback. */
export type StoredOauth = {
  /** Plugin sign-in session to approve once signed in. */
  session?: string
  /** Where to go after a web sign-in. */
  returnTo?: string
  provider: string
  state: string
  codeVerifier: string
  redirectUrl: string
}

/** The Microsoft provider, or null when an admin hasn't enabled it. */
export async function getMicrosoftProvider() {
  const methods = await pb.collection("users").listAuthMethods({ requestKey: null })
  return methods.oauth2?.providers?.find((p) => p.name === OAUTH_PROVIDER) ?? null
}

/**
 * Send the browser to Microsoft. /oauth/callback finishes the sign-in, then
 * approves `session` for the plugin or goes to `returnTo`.
 */
export async function redirectToMicrosoft(target: { session: string } | { returnTo: string }) {
  const provider = await getMicrosoftProvider()
  if (!provider?.authURL) {
    throw new Error(
      "Microsoft sign-in isn't enabled. An admin can turn it on in PocketBase Admin → users → OAuth2.",
    )
  }
  const redirectUrl = `${window.location.origin}/oauth/callback`
  const stored: StoredOauth = {
    ...target,
    provider: provider.name,
    state: provider.state,
    codeVerifier: provider.codeVerifier,
    redirectUrl,
  }
  sessionStorage.setItem(OAUTH_STORAGE_KEY, JSON.stringify(stored))
  window.location.assign(provider.authURL + encodeURIComponent(redirectUrl))
}

const SESSION_GONE =
  "This sign-in link has expired or was already used. Start again from the Figma plugin."

/** The confirmation code the plugin is showing for this session. */
export async function getPluginSessionCode(session: string): Promise<string> {
  try {
    const res = await pb.send<{ code: string }>(
      `/api/plugin-auth/sessions/${encodeURIComponent(session)}`,
      { method: "GET", requestKey: null },
    )
    return res.code
  } catch (err) {
    throw new Error(isNotFound(err) ? SESSION_GONE : errorMessage(err), { cause: err })
  }
}

/** Approve the plugin session as the signed-in user. */
export async function approvePluginSession(session: string): Promise<void> {
  try {
    await pb.send(`/api/plugin-auth/sessions/${encodeURIComponent(session)}/complete`, {
      method: "POST",
      requestKey: null,
    })
  } catch (err) {
    throw new Error(isNotFound(err) ? SESSION_GONE : errorMessage(err), { cause: err })
  }
}

function isNotFound(err: unknown): boolean {
  return typeof err === "object" && err !== null && "status" in err && err.status === 404
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
