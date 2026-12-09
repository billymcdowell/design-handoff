import { useState, type FormEvent } from "react"
import type { ServerInfo } from "../../messages"

export type LoginWaiting = "microsoft" | "password" | null

export function LoginView(props: {
  server: ServerInfo
  waiting: LoginWaiting
  code: string | null
  error: string | null
  onMicrosoft: () => void
  onReopen: () => void
  onPassword: (email: string, password: string) => void
  onCancel: () => void
  onChangeServer: () => void
  onRetry: () => void
}) {
  const { server, waiting, code, error } = props
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const busy = waiting !== null

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (busy || !email.trim() || !password) return
    props.onPassword(email.trim(), password)
  }

  if (waiting === "microsoft") {
    return (
      <div className="view">
        <h1>Finish signing in in your browser</h1>
        {code ? (
          <>
            <p>Check that the browser page shows this code, then continue there:</p>
            <p className="code" aria-label={`Code ${code.split("").join(" ")}`}>
              {code}
            </p>
          </>
        ) : (
          <p>Opening the sign-in page…</p>
        )}
        <button type="button" onClick={props.onReopen} disabled={!code}>
          Open the sign-in page again
        </button>
        <button type="button" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    )
  }

  return (
    <div className="view">
      <h1>Design Handoff</h1>
      <p className="small muted">
        Signing in to <strong>{server.url}</strong>.{" "}
        <button type="button" className="linkbtn" onClick={props.onChangeServer}>
          Change server
        </button>
      </p>
      {error && (
        <div className="error small">
          {error}{" "}
          <button type="button" className="linkbtn" onClick={props.onRetry}>
            Try again
          </button>
        </div>
      )}

      {server.microsoft && (
        <button className="primary" onClick={props.onMicrosoft} disabled={busy}>
          Sign in with Microsoft
        </button>
      )}
      {server.microsoft && server.password && (
        <div className="auth-divider">
          <span>or</span>
        </div>
      )}
      {server.password && (
        <form className="auth-form" onSubmit={handleSubmit}>
          <div>
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy}
              required
            />
          </div>
          <div>
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
              required
            />
          </div>
          <button
            className={server.microsoft ? undefined : "primary"}
            type="submit"
            disabled={busy || !email.trim() || !password}
          >
            {waiting === "password" ? "Signing in…" : "Sign in with email"}
          </button>
        </form>
      )}
      {!server.microsoft && !server.password && (
        <p className="small">This server has no sign-in method turned on. Ask your admin to enable one.</p>
      )}

      <div className="spacer" />
      <p className="small muted">
        Designers can publish. Developer accounts can sign in but can't publish. New Microsoft accounts start as
        developers until an admin changes their role.
      </p>
    </div>
  )
}
