import { useState, type FormEvent } from "react"

export function ServerView(props: {
  suggested: string
  error: string | null
  checking: boolean
  onSubmit: (url: string) => void
}) {
  const [url, setUrl] = useState(props.suggested)

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (url.trim() && !props.checking) props.onSubmit(url.trim())
  }

  return (
    <div className="view">
      <h1>Connect to your server</h1>
      <p>Enter the address of your team's Design Handoff server. You can find it in your browser when you open the web app.</p>
      {props.error && <div className="error small">{props.error}</div>}
      <form className="auth-form" onSubmit={handleSubmit}>
        <div>
          <label htmlFor="server">Server address</label>
          <input
            id="server"
            type="text"
            inputMode="url"
            autoComplete="url"
            spellCheck={false}
            placeholder="handoff.example.com"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            disabled={props.checking}
          />
        </div>
        <button className="primary" type="submit" disabled={props.checking || !url.trim()}>
          {props.checking ? "Checking…" : "Continue"}
        </button>
      </form>
    </div>
  )
}
