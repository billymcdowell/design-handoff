import { useEffect, useState } from "react"
import { useNavigate, useSearchParams } from "react-router"
import { Loader2 } from "lucide-react"
import { signInWithPassword } from "@/lib/auth"
import { getMicrosoftProvider, redirectToMicrosoft } from "@/lib/oauth-relay"
import { toast } from "@/lib/toast"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

function getPostLoginRedirect(redirect: string | null): string {
  if (!redirect) return "/projects"
  if (!redirect.startsWith("/") || redirect.startsWith("//")) return "/projects"
  if (redirect.startsWith("/login") || redirect.startsWith("/logout")) return "/projects"
  return redirect
}

export default function LoginPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  const [microsoft, setMicrosoft] = useState(false)

  const redirectTo = getPostLoginRedirect(searchParams.get("redirect"))

  useEffect(() => {
    let cancelled = false
    getMicrosoftProvider()
      .then((provider) => {
        if (!cancelled) setMicrosoft(Boolean(provider?.authURL))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  async function onMicrosoft() {
    setIsLoading(true)
    try {
      await redirectToMicrosoft({ returnTo: redirectTo })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
      setIsLoading(false)
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setIsLoading(true)
    try {
      await signInWithPassword(email, password)
      toast.success("Welcome back")
      navigate(redirectTo, { replace: true })
    } catch {
      toast.error("Invalid email or password")
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="flex min-h-svh items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="text-center">
          <CardTitle className="text-xl">Welcome back</CardTitle>
          <CardDescription>
            Sign in with your Design Handoff account. Admins manage the server at /_/.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {microsoft && (
            <>
              <Button type="button" variant="outline" className="w-full" disabled={isLoading} onClick={() => void onMicrosoft()}>
                Sign in with Microsoft
              </Button>
              <div className="my-4 flex items-center gap-3 text-xs text-muted-foreground">
                <span className="h-px flex-1 bg-border" />
                or
                <span className="h-px flex-1 bg-border" />
              </div>
            </>
          )}
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                placeholder="m@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                placeholder="********"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
              />
            </div>
            <Button type="submit" className="w-full" disabled={isLoading}>
              {isLoading ? <Loader2 className="size-4 animate-spin" /> : "Login"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
