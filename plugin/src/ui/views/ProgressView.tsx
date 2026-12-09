import { useState } from "react"
import type { UploadProgress } from "../../types"
import { post } from "../bridge"
import { copyToClipboard } from "../clipboard"

export function ProgressView(props: {
  progress: UploadProgress
  startTime: number | null
  onDone: () => void
}) {
  const { progress, startTime, onDone } = props
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const percent = Math.min(
    100,
    Math.round((progress.current / progress.total) * 100),
  )

  function getEstimatedTime(): string {
    if (!startTime || progress.current === 0) return "Calculating..."
    if (!progress.updatedAt) return "Calculating..."
    const elapsed = progress.updatedAt - startTime
    const msPerItem = elapsed / progress.current
    const remainingMs = msPerItem * (progress.total - progress.current)
    if (remainingMs < 1000) return "Almost done..."
    const seconds = Math.ceil(remainingMs / 1000)
    return seconds > 60
      ? `${Math.ceil(seconds / 60)}m remaining`
      : `${seconds}s remaining`
  }

  function copyText(key: string, text: string) {
    // Keep this synchronous so the click gesture stays valid for execCommand.
    const ok = copyToClipboard(text)
    if (!ok) return
    setCopiedKey(key)
    window.setTimeout(() => {
      setCopiedKey((current) => (current === key ? null : current))
    }, 1500)
  }

  function openUrl(url: string) {
    post({ type: "OPEN_EXTERNAL", url })
  }

  if (progress.status === "complete") {
    const uploaded = progress.uploadedFrames ?? []
    const skipped = progress.skippedFrames ?? []
    const allSkipped = uploaded.length === 0 && skipped.length > 0
    const allLinksText = uploaded.map((f) => `${f.name}\n${f.url}`).join("\n\n")

    return (
      <div className="view center">
        <div className="emoji">{allSkipped ? "↷" : "✅"}</div>
        <h1>{allSkipped ? "Nothing New to Publish" : "Published Successfully!"}</h1>
        <p>
          {allSkipped
            ? "Every selected frame matched the latest version — no new versions were created."
            : "Your design has been uploaded to Design Handoff."}
        </p>
        <div className="card" style={{ width: "100%" }}>
          <strong>Summary:</strong>
          {uploaded.length > 0 && (
            <span className="small">
              Uploaded: {uploaded.length} frame
              {uploaded.length === 1 ? "" : "s"}
            </span>
          )}
          {skipped.length > 0 && (
            <span className="small">
              Skipped (no changes): {skipped.join(", ")}
            </span>
          )}
          {uploaded.length === 0 && skipped.length === 0 && (
            <span className="small">Total items processed: {progress.total}</span>
          )}
        </div>
        {uploaded.length > 0 && (
          <div className="card share-card" style={{ width: "100%" }}>
            <div className="row between">
              <strong>Share links</strong>
              {uploaded.length > 1 && (
                <button
                  type="button"
                  className="linkbtn"
                  onClick={() => copyText("all", allLinksText)}
                >
                  {copiedKey === "all" ? "Copied!" : "Copy all"}
                </button>
              )}
            </div>
            <ul className="share-list">
              {uploaded.map((frame) => (
                <li key={frame.id} className="share-item">
                  <div className="share-meta">
                    <span className="share-name">{frame.name}</span>
                    <span className="share-url" title={frame.url}>
                      {frame.url}
                    </span>
                  </div>
                  <div className="share-actions">
                    <button
                      type="button"
                      className="share-copy"
                      onClick={() => copyText(frame.id, frame.url)}
                    >
                      {copiedKey === frame.id ? "Copied!" : "Copy"}
                    </button>
                    <button
                      type="button"
                      className="share-open"
                      title="Open in browser"
                      aria-label={`Open ${frame.name} in browser`}
                      onClick={() => openUrl(frame.url)}
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 16 16"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M6.5 3.5H3.5A1 1 0 0 0 2.5 4.5v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                        />
                        <path
                          d="M9.5 2.5h4v4M13.5 2.5l-6 6"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
        <button className="primary" onClick={onDone}>
          Done
        </button>
      </div>
    )
  }

  if (progress.status === "error") {
    return (
      <div className="view center">
        <div className="emoji">❌</div>
        <h1>Upload Failed</h1>
        <p className="error">{progress.error || "Something went wrong."}</p>
        <button className="primary" onClick={onDone}>
          Go Back
        </button>
      </div>
    )
  }

  const header =
    progress.status === "uploading" ? "Publishing..." : "Processing Design..."

  return (
    <div className="view">
      <h1>{header}</h1>
      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${percent}%` }} />
      </div>
      <div className="row between small muted">
        <span>{percent}%</span>
        <span>{getEstimatedTime()}</span>
      </div>
      <p className="small">{progress.currentItemName}</p>
      <p className="small muted">Please do not close the plugin window.</p>
    </div>
  )
}
