import { useEffect, useState } from "react"
import { Link, useSearchParams } from "react-router"
import { CheckCircle2, Loader2, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  approvePluginSession,
  getMicrosoftProvider,
  getPluginSessionCode,
  redirectToMicrosoft,
} from "@/lib/oauth-relay"
import { useAuth } from "@/providers/auth-provider"

type Loaded = { code: string; microsoft: boolean }

/**
 * Opened by the Figma plugin with ?session=<id>. Shows the same confirmation
 * code as the plugin, and approves the sign-in only after the person checks it.
 * A link someone else sent can't sign them in: the plugin that started the
 * session holds a secret that this page never sees.
 */
export default function OauthStartPage() {
  const [searchParams] = useSearchParams()
  const session = (searchParams.get("session") || "").trim()
  const { user, isLoading: authLoading } = useAuth()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [status, setStatus] = useState<"idle" | "working" | "done">("idle")
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!session) return
    let cancelled = false
    Promise.all([getPluginSessionCode(session), getMicrosoftProvider().catch(() => null)])
      .then(([code, provider]) => {
        if (!cancelled) setLoaded({ code, microsoft: Boolean(provider?.authURL) })
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [session])

  async function approve() {
    setStatus("working")
    try {
      await approvePluginSession(session)
      setStatus("done")
    } catch (err) {
      setStatus("idle")
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function continueWithMicrosoft() {
    setStatus("working")
    try {
      await redirectToMicrosoft({ session })
    } catch (err) {
      setStatus("idle")
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const shownError = !session ? "This link is missing its sign-in session. Start again from the Figma plugin." : error

  if (shownError) {
    return (
      <Shell icon={<XCircle className="mx-auto size-8 text-destructive" />} title="Can't sign in to the plugin">
        <p className="text-sm text-muted-foreground">{shownError}</p>
      </Shell>
    )
  }

  if (status === "done") {
    return (
      <Shell icon={<CheckCircle2 className="mx-auto size-8 text-green-600" />} title="Plugin signed in">
        <p className="text-sm text-muted-foreground">You can close this tab and go back to Figma.</p>
      </Shell>
    )
  }

  if (!loaded || authLoading) {
    return (
      <Shell icon={<Loader2 className="mx-auto size-6 animate-spin text-muted-foreground" />} title="Loading…" />
    )
  }

  const busy = status === "working"
  const loginLink = `/login?${new URLSearchParams({ redirect: `/oauth/start?session=${session}` })}`

  return (
    <Shell title="Sign in to the Figma plugin">
      <p className="text-sm text-muted-foreground">Check that this code matches the one in the plugin.</p>
      <p className="font-mono text-3xl font-semibold tracking-widest" aria-label={`Code ${loaded.code.split("").join(" ")}`}>
        {loaded.code}
      </p>
      <div className="space-y-2 pt-2">
        {user ? (
          <>
            <Button className="w-full" disabled={busy} onClick={() => void approve()}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : `Continue as ${user.name || user.email}`}
            </Button>
            {loaded.microsoft && (
              <Button variant="outline" className="w-full" disabled={busy} onClick={() => void continueWithMicrosoft()}>
                Use another Microsoft account
              </Button>
            )}
          </>
        ) : (
          <>
            {loaded.microsoft && (
              <Button className="w-full" disabled={busy} onClick={() => void continueWithMicrosoft()}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : "Continue with Microsoft"}
              </Button>
            )}
            <Button variant={loaded.microsoft ? "outline" : "default"} className="w-full" render={<Link to={loginLink} />}>
              Sign in with email and password
            </Button>
          </>
        )}
      </div>
      <p className="pt-2 text-xs text-muted-foreground">
        Didn't start signing in from Figma? Close this page. Someone may be trying to get into your account.
      </p>
    </Shell>
  )
}

function Shell({ icon, title, children }: { icon?: React.ReactNode; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex min-h-svh items-center justify-center p-4">
      <div className="w-full max-w-sm space-y-3 text-center">
        {icon}
        <h1 className="text-xl font-semibold text-balance">{title}</h1>
        {children}
      </div>
    </div>
  )
}
