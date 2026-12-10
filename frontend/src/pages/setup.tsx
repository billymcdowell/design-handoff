import { CircleAlert, CircleCheck, CircleDashed, ExternalLink, Server } from "lucide-react"
import { Navigate } from "react-router"
import { Skeleton } from "@/components/ui/skeleton"
import { useServerSetup } from "@/hooks/data"
import type { ServerSetup } from "@/lib/api"
import { pb } from "@/lib/pocketbase"
import { useAuth } from "@/providers/auth-provider"

type Status = "ok" | "todo" | "optional"

interface Check {
  title: string
  status: Status
  detail: React.ReactNode
  /** Path in the PocketBase admin UI, e.g. "#/settings/mail". */
  admin?: string
}

const STATUS_ICON = {
  ok: <CircleCheck className="size-5 text-emerald-600 dark:text-emerald-400" aria-label="Done" />,
  todo: <CircleAlert className="size-5 text-amber-600 dark:text-amber-400" aria-label="To do" />,
  optional: <CircleDashed className="text-muted-foreground size-5" aria-label="Optional" />,
}

function serverOrigin(): string {
  return new URL(pb.baseURL, window.location.origin).origin
}

function Code({ children }: { children: React.ReactNode }) {
  return <code className="bg-muted rounded px-1 py-0.5 font-mono text-xs">{children}</code>
}

function checksFor(setup: ServerSetup): Check[] {
  const origin = serverOrigin()
  const appUrl = setup.appUrl.replace(/\/+$/, "")
  return [
    {
      title: "Application URL",
      status: appUrl === origin ? "ok" : "todo",
      detail:
        appUrl === origin ? (
          <>Set to {appUrl}. Sign-in redirects and emails use it.</>
        ) : (
          <>
            It's <Code>{appUrl || "empty"}</Code>, but the app runs at <Code>{origin}</Code>.
            Microsoft sign-in redirects and email links use this address. Set it in
            Settings → Application.
          </>
        ),
      admin: "#/settings",
    },
    {
      title: "Microsoft sign-in",
      status: setup.microsoft ? "ok" : "optional",
      detail: setup.microsoft ? (
        <>Enabled. New accounts start as developers.</>
      ) : (
        <>
          Lets people sign in with their work account, in the web app and the Figma
          plugin. In Collections → users → Options → OAuth2, add Microsoft with the
          redirect URL <Code>{`${origin}/api/oauth2-redirect`}</Code>.
        </>
      ),
      admin: "#/collections?collection=users",
    },
    ...(setup.microsoft
      ? [
          {
            title: "Who can sign up",
            status: setup.allowedEmailDomains.length > 0 ? "ok" : "todo",
            detail:
              setup.allowedEmailDomains.length > 0 ? (
                <>Microsoft accounts from {setup.allowedEmailDomains.join(", ")}.</>
              ) : (
                <>
                  Anyone with a Microsoft account can create a developer account. Set{" "}
                  <Code>DH_ALLOWED_EMAIL_DOMAINS</Code> (e.g. <Code>example.com</Code>) and
                  restart the server.
                </>
              ),
          } satisfies Check,
        ]
      : []),
    {
      title: "Email and password sign-in",
      status: setup.password ? "ok" : "optional",
      detail: setup.password ? (
        <>
          Enabled. Create accounts in Collections → users and set each one's role to
          designer or developer. There is no open sign-up.
        </>
      ) : (
        <>Turned off. Only Microsoft sign-in works.</>
      ),
      admin: "#/collections?collection=users",
    },
    {
      title: "Email delivery (SMTP)",
      status: setup.smtp ? "ok" : setup.password ? "todo" : "optional",
      detail: setup.smtp ? (
        <>Configured.</>
      ) : (
        <>
          Password resets and verification emails need an SMTP server. Set one up in
          Settings → Mail settings.
        </>
      ),
      admin: "#/settings/mail",
    },
    {
      title: "Backups",
      status: setup.backups ? "ok" : "todo",
      detail: setup.backups ? (
        <>
          Scheduled (<Code>{setup.backups}</Code>), stored{" "}
          {setup.s3Backups ? "in S3" : "in pb_data/backups on this server"}.
        </>
      ) : (
        <>
          No scheduled backups. Set <Code>DH_BACKUP_CRON</Code> (e.g. <Code>0 3 * * *</Code>{" "}
          for 3 am daily) or use Settings → Backups. Keep copies off this server too.
        </>
      ),
      admin: "#/settings/backups",
    },
    {
      title: "Rate limits",
      status: setup.rateLimits ? "ok" : "todo",
      detail: setup.rateLimits ? (
        <>On, so password guessing and floods of requests are slowed down.</>
      ) : (
        <>Off. Turn them on in Settings → Application → Rate limiting.</>
      ),
      admin: "#/settings",
    },
    {
      title: "Reverse proxy",
      status: setup.trustedProxy ? "ok" : "optional",
      detail: setup.trustedProxy ? (
        <>Client IPs are read from the proxy's headers.</>
      ) : (
        <>
          If a proxy (Caddy, nginx, a load balancer) sits in front of the server, add
          its header (usually <Code>X-Forwarded-For</Code>) under Settings → Application →
          User IP proxy headers. Otherwise every request seems to come from the proxy
          and shares one rate limit.
        </>
      ),
      admin: "#/settings",
    },
    {
      title: "Private images",
      status: setup.privateFiles ? "ok" : "optional",
      detail: setup.privateFiles ? (
        <>Image URLs only work for signed-in users.</>
      ) : (
        <>
          Anyone with an image's URL can open it. Set <Code>DH_PRIVATE_FILES=true</Code> so
          images need a sign-in.
        </>
      ),
    },
    {
      title: "Old versions",
      status: setup.keepVersions > 0 ? "ok" : "optional",
      detail:
        setup.keepVersions > 0 ? (
          <>The newest {setup.keepVersions} versions of each screen are kept.</>
        ) : (
          <>
            Every published version is kept. Set <Code>DH_KEEP_VERSIONS</Code> (e.g.{" "}
            <Code>20</Code>) to delete older ones and their images.
          </>
        ),
    },
  ]
}

export default function SetupPage() {
  const { canManage } = useAuth()
  const { data: setup, isLoading, error } = useServerSetup(canManage)

  if (!canManage) return <Navigate to="/projects" replace />

  const checks = setup ? checksFor(setup) : []
  const todo = checks.filter((c) => c.status === "todo").length
  const adminUrl = `${serverOrigin()}/_/`

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <div className="text-muted-foreground flex items-center gap-2 text-sm">
          <Server className="size-4" />
          <span>Only designers see this page</span>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">Server setup</h1>
        <p className="text-muted-foreground text-sm">
          What this Design Handoff server still needs. Most settings are in the{" "}
          <a href={adminUrl} target="_blank" rel="noreferrer" className="text-foreground underline">
            PocketBase admin
          </a>{" "}
          (sign in as an admin). Settings named <Code>DH_…</Code> are environment variables;
          restart the server after changing them.
        </p>
        {setup && (
          <p className="text-sm font-medium">
            {todo === 0 ? "Nothing left to do." : `${todo} ${todo === 1 ? "item needs" : "items need"} attention.`}
          </p>
        )}
      </header>

      {isLoading && !setup && <Skeleton className="h-96 w-full rounded-xl" />}
      {!!error && !setup && (
        <p className="text-destructive text-sm">Couldn't load the server setup.</p>
      )}

      {setup && (
        <ul className="divide-border divide-y rounded-xl border">
          {checks.map((check) => (
            <li key={check.title} className="flex gap-3 p-4">
              <span className="mt-0.5 shrink-0">{STATUS_ICON[check.status]}</span>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-medium">{check.title}</h2>
                  {check.admin && check.status !== "ok" && (
                    <a
                      href={`${adminUrl}${check.admin}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs"
                    >
                      Open in admin
                      <ExternalLink className="size-3" />
                    </a>
                  )}
                </div>
                <p className="text-muted-foreground text-sm">{check.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
