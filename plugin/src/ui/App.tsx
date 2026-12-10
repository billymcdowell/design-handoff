import { useEffect, useState } from "react"
import type { AuthState, MainToUi, ServerInfo } from "../messages"
import type { Project, UploadProgress } from "../types"
import { post, randomSecret, useMainMessages } from "./bridge"
import { DashboardView } from "./views/DashboardView"
import { LoginView, type LoginWaiting } from "./views/LoginView"
import { ProgressView } from "./views/ProgressView"
import { ServerView } from "./views/ServerView"
import { convertImage } from "./webp"

const READ_ONLY = "❌ This account is read-only. Ask an admin to set your role to designer."

export function App() {
  // Server and sign-in. `undefined` means the main thread hasn't answered yet.
  const [server, setServer] = useState<ServerInfo | null | undefined>(undefined)
  const [serverSuggested, setServerSuggested] = useState("")
  const [serverError, setServerError] = useState<string | null>(null)
  const [checkingServer, setCheckingServer] = useState(false)
  const [auth, setAuth] = useState<AuthState | undefined>(undefined)
  const [loginWaiting, setLoginWaiting] = useState<LoginWaiting>(null)
  const [loginCode, setLoginCode] = useState<string | null>(null)

  // Dashboard.
  const [projects, setProjects] = useState<Project[]>([])
  const [selectedProjectId, setSelectedProjectId] = useState("")
  const [loadingProjects, setLoadingProjects] = useState(false)
  const [selectionCount, setSelectionCount] = useState(0)
  const [duplicateNames, setDuplicateNames] = useState<string[]>([])
  const [busy, setBusy] = useState<"publish" | "foundations" | "components" | null>(null)
  const [progress, setProgress] = useState<UploadProgress | null>(null)
  const [startTime, setStartTime] = useState<number | null>(null)
  const [foundationsNote, setFoundationsNote] = useState<string | null>(null)
  const [componentsNote, setComponentsNote] = useState<string | null>(null)

  useEffect(() => {
    post({ type: "INIT" })
  }, [])

  useMainMessages((msg: MainToUi) => {
    switch (msg.type) {
      case "SELECTION_CHANGED":
        setSelectionCount(msg.count)
        setDuplicateNames(msg.duplicateNames)
        break

      case "SERVER":
        setCheckingServer(false)
        setServer(msg.server)
        setServerSuggested(msg.suggested)
        setServerError(msg.error ?? null)
        break

      case "AUTH":
        setLoginWaiting(null)
        setLoginCode(null)
        setAuth(msg.auth)
        if (msg.auth.signedIn) {
          setServerError(null)
          setLoadingProjects(true)
          post({ type: "FETCH_PROJECTS" })
        } else {
          setProjects([])
          setSelectedProjectId("")
          setBusy(null)
          setProgress(null)
        }
        break

      case "LOGIN_CODE":
        setLoginCode(msg.code)
        break

      case "PROJECTS_LOADED":
        setProjects(msg.projects)
        setLoadingProjects(false)
        if (msg.projects.length === 1) setSelectedProjectId(msg.projects[0].id)
        break

      case "PROJECTS_ERROR":
        setLoadingProjects(false)
        post({ type: "NOTIFY", message: `❌ Couldn't load projects: ${msg.error}` })
        break

      case "PROGRESS":
        setProgress({
          current: msg.current,
          total: Math.max(msg.total, 1),
          currentItemName: msg.currentItemName,
          status: msg.status,
          updatedAt: Date.now(),
        })
        break

      case "PUBLISH_COMPLETE":
        setBusy(null)
        setProgress((prev) =>
          msg.success
            ? {
                current: prev?.total ?? 1,
                total: prev?.total ?? 1,
                currentItemName: "",
                status: "complete",
                uploadedFrames: msg.uploadedFrames,
                skippedFrames: msg.skippedFrames,
              }
            : { current: 0, total: 1, currentItemName: "", status: "error", error: msg.error },
        )
        if (msg.success) post({ type: "FETCH_PROJECTS" })
        break

      case "FOUNDATIONS_SYNC_COMPLETE":
        setBusy(null)
        setFoundationsNote(
          msg.success
            ? `Synced “${msg.fileName || "this file"}” (${msg.changeLabel || "no changes"}). Other Figma files’ slices are kept.`
            : msg.error || null,
        )
        break

      case "COMPONENTS_SYNC_PROGRESS":
        setComponentsNote(msg.currentItemName ? `${msg.currentItemName} (${msg.current}/${msg.total})` : null)
        break

      case "COMPONENTS_SYNC_COMPLETE": {
        setBusy(null)
        if (!msg.success) {
          setComponentsNote(msg.error || null)
          break
        }
        const failed = msg.failed ?? []
        const synced = `Synced “${msg.fileName || "this file"}” (${msg.changeLabel || "no changes"}).`
        setComponentsNote(
          failed.length > 0
            ? `${synced} ${failed.length} couldn't be saved: ${failed.join("; ")}`
            : `${synced} Other Figma files’ slices are kept.`,
        )
        break
      }

      case "CONVERT_IMAGE":
        void convertImage(msg)
        break
    }
  })

  function requirePublisher(): boolean {
    if (auth?.signedIn && auth.canPublish) return true
    post({ type: "NOTIFY", message: READ_ONLY })
    return false
  }

  function handlePublish() {
    if (!requirePublisher()) return
    if (!selectedProjectId) {
      post({ type: "NOTIFY", message: "❌ Choose a project first" })
      return
    }
    setBusy("publish")
    setStartTime(Date.now())
    setProgress({ current: 0, total: 1, currentItemName: "Processing design…", status: "processing" })
    post({ type: "PUBLISH", projectId: selectedProjectId })
  }

  function handleSyncFoundations() {
    if (!requirePublisher()) return
    setBusy("foundations")
    setFoundationsNote(null)
    post({ type: "SYNC_FOUNDATIONS" })
  }

  function handleSyncComponents() {
    if (!requirePublisher()) return
    setBusy("components")
    setComponentsNote(null)
    post({ type: "SYNC_COMPONENTS" })
  }

  function handleMicrosoft() {
    setLoginWaiting("microsoft")
    setLoginCode(null)
    setServerError(null)
    setAuth({ signedIn: false })
    post({ type: "LOGIN_MICROSOFT", secret: randomSecret() })
  }

  function handlePassword(email: string, password: string) {
    setLoginWaiting("password")
    setAuth({ signedIn: false })
    post({ type: "LOGIN_PASSWORD", email, password })
  }

  // ── Views ───────────────────────────────────────────────────────────────────
  if (server === undefined || (server && auth === undefined)) {
    return (
      <div className="view">
        <p>Loading…</p>
      </div>
    )
  }

  if (server === null) {
    return (
      <ServerView
        key={serverSuggested}
        suggested={serverSuggested}
        error={serverError}
        checking={checkingServer}
        onSubmit={(url) => {
          setCheckingServer(true)
          setServerError(null)
          post({ type: "SET_SERVER", url })
        }}
      />
    )
  }

  if (!auth?.signedIn) {
    return (
      <LoginView
        server={server}
        waiting={loginWaiting}
        code={loginCode}
        error={auth?.error ?? serverError}
        onMicrosoft={handleMicrosoft}
        onReopen={() => post({ type: "REOPEN_LOGIN_PAGE" })}
        onPassword={handlePassword}
        onCancel={() => post({ type: "CANCEL_LOGIN" })}
        onChangeServer={() => post({ type: "CHANGE_SERVER" })}
        onRetry={() => {
          setAuth(undefined)
          post({ type: "INIT" })
        }}
      />
    )
  }

  if (progress !== null) {
    return <ProgressView progress={progress} startTime={startTime} onDone={() => setProgress(null)} />
  }

  return (
    <DashboardView
      projects={projects}
      loadingProjects={loadingProjects}
      selectedProjectId={selectedProjectId}
      setSelectedProjectId={setSelectedProjectId}
      selectionCount={selectionCount}
      duplicateNames={duplicateNames}
      displayName={auth.displayName}
      canPublish={auth.canPublish}
      isPublishing={busy === "publish"}
      isExporting={busy === "foundations"}
      isSyncingComponents={busy === "components"}
      foundationsNote={foundationsNote}
      componentsNote={componentsNote}
      onPublish={handlePublish}
      onExportFoundational={handleSyncFoundations}
      onSyncComponents={handleSyncComponents}
      onLogout={() => post({ type: "LOGOUT" })}
    />
  )
}
