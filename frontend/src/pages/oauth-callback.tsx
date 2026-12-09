import { useEffect, useState } from "react"
import { useNavigate, useSearchParams } from "react-router"
import { CheckCircle2, Loader2, XCircle } from "lucide-react"
import { pb } from "@/lib/pocketbase"
import { USERS_COLLECTION } from "@/lib/auth"
import { approvePluginSession, OAUTH_STORAGE_KEY, type StoredOauth } from "@/lib/oauth-relay"

/** React StrictMode runs effects twice in development; a code can be exchanged once. */
let exchangedCode: string | null = null

function readStored(): StoredOauth | null {
  try {
    const raw = sessionStorage.getItem(OAUTH_STORAGE_KEY)
    return raw ? (JSON.parse(raw) as StoredOauth) : null
  } catch {
    return null
  }
}

/**
 * Microsoft redirects here with ?code=&state=. Exchanges the code with
 * PocketBase, then either approves the plugin session started on
 * /oauth/start or continues to the page the person signed in from.
 */
export default function OauthCallbackPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const [status, setStatus] = useState<"working" | "done" | "error">("working")
  const [message, setMessage] = useState("Completing Microsoft sign-in…")

  useEffect(() => {
    const code = searchParams.get("code")
    const state = searchParams.get("state")
    const oauthError = searchParams.get("error")
    if (code && code === exchangedCode) return
    exchangedCode = code

    function fail(text: string) {
      sessionStorage.removeItem(OAUTH_STORAGE_KEY)
      setStatus("error")
      setMessage(text)
    }

    async function finish() {
      if (oauthError) {
        return fail(searchParams.get("error_description") || oauthError || "Microsoft sign-in was cancelled.")
      }
      const stored = readStored()
      if (!code || !state || !stored?.codeVerifier || !stored.redirectUrl) {
        return fail("Sign-in expired or was opened in a different browser. Start again.")
      }
      if (stored.state !== state) {
        return fail("Sign-in state didn't match. Start again.")
      }
      try {
        await pb
          .collection(USERS_COLLECTION)
          .authWithOAuth2Code(stored.provider, code, stored.codeVerifier, stored.redirectUrl, {
            emailVisibility: true,
          })
        sessionStorage.removeItem(OAUTH_STORAGE_KEY)
        if (stored.session) {
          await approvePluginSession(stored.session)
          setStatus("done")
          setMessage("The Figma plugin is signed in. You can close this tab and go back to Figma.")
        } else {
          navigate(stored.returnTo || "/projects", { replace: true })
        }
      } catch (err) {
        fail(err instanceof Error ? err.message : String(err))
      }
    }

    void finish()
  }, [searchParams, navigate])

  return (
    <div className="flex min-h-svh items-center justify-center p-4">
      <div className="w-full max-w-sm space-y-3 text-center">
        {status === "working" && <Loader2 className="mx-auto size-6 animate-spin text-muted-foreground" />}
        {status === "done" && <CheckCircle2 className="mx-auto size-8 text-green-600" />}
        {status === "error" && <XCircle className="mx-auto size-8 text-destructive" />}
        <h1 className="text-xl font-semibold">
          {status === "working" ? "Signing you in…" : status === "done" ? "Signed in" : "Sign-in failed"}
        </h1>
        <p className="text-sm text-muted-foreground">{message}</p>
      </div>
    </div>
  )
}
