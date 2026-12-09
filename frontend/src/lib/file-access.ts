import { useEffect, useSyncExternalStore } from "react"
import { pb } from "./pocketbase"

/**
 * File tokens for servers started with DH_PRIVATE_FILES. Image URLs then need
 * `?token=`, a short-lived token from `/api/files/token`. The token is read
 * when a URL is built (see `fileUrl`), so images already on screen keep their
 * URL and only new renders pick up a refreshed token.
 */
interface FileAccess {
  /** User the token belongs to; null before the first check. */
  userId: string | null
  ready: boolean
  privateFiles: boolean
  token: string
}

let state: FileAccess = { userId: null, ready: false, privateFiles: false, token: "" }
let privateFilesCheck: Promise<boolean> | null = null
let loadingFor: string | null = null
let refreshTimer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

function setState(next: FileAccess) {
  state = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return state
}

/** Whether this server protects its files. Asked once per page load. */
function serverHasPrivateFiles(): Promise<boolean> {
  privateFilesCheck ??= pb
    .send<{ privateFiles?: boolean }>("/api/design-handoff/info", { requestKey: null })
    .then((info) => info.privateFiles === true)
    .catch(() => {
      // Try again next time rather than caching a network error.
      privateFilesCheck = null
      return false
    })
  return privateFilesCheck
}

/** Seconds until the JWT expires, or null if it can't be read. */
function secondsLeft(token: string): number | null {
  try {
    const payload = JSON.parse(
      atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
    ) as { exp?: number }
    return typeof payload.exp === "number" ? payload.exp - Date.now() / 1000 : null
  } catch {
    return null
  }
}

function scheduleRefresh(userId: string, delaySeconds: number) {
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => void load(userId), Math.max(5, delaySeconds) * 1000)
}

async function load(userId: string): Promise<void> {
  const privateFiles = await serverHasPrivateFiles()
  if (pb.authStore.record?.id !== userId) return
  if (!privateFiles) {
    setState({ userId, ready: true, privateFiles: false, token: "" })
    return
  }
  try {
    const token = await pb.files.getToken({ requestKey: null })
    if (pb.authStore.record?.id !== userId) return
    setState({ userId, ready: true, privateFiles: true, token })
    // Refresh before it expires: halfway through a short token, five
    // minutes ahead of a long one.
    const left = secondsLeft(token) ?? 180
    scheduleRefresh(userId, Math.max(left / 2, left - 300))
  } catch {
    // Show the app anyway (images may not load) and try again shortly.
    setState({ ...state, userId, ready: true, privateFiles: true })
    scheduleRefresh(userId, 30)
  }
}

function ensure(userId: string | null) {
  if (!userId) {
    clearTimeout(refreshTimer)
    if (state.userId !== null) setState({ userId: null, ready: false, privateFiles: false, token: "" })
    return
  }
  if ((state.userId === userId && state.ready) || loadingFor === userId) return
  loadingFor = userId
  void load(userId).finally(() => {
    if (loadingFor === userId) loadingFor = null
  })
}

/** The token to add to file URLs, or "" when files are public. */
export function currentFileToken(): string {
  return state.privateFiles ? state.token : ""
}

/**
 * True once image URLs can be built for this user: right away on servers
 * with public files, after the first file token on private ones.
 */
export function useFileAccessReady(userId: string | null): boolean {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot)
  useEffect(() => ensure(userId), [userId])
  return !userId || (snapshot.userId === userId && snapshot.ready)
}
