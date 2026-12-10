/// <reference types="@figma/plugin-typings" />

// ─── Design Handoff — main thread entry + message router ───────────────────
// The main thread owns the server URL and the auth token. The UI sends
// UiToMain messages and renders the MainToUi messages it gets back.

import { PRESET_SERVER_URL } from "../constants"
import type { AuthState, MainToUi, UiToMain } from "../messages"
import { imageConverted } from "./imageConvert"
import { clearPendingImages } from "./imageStore"
import { clearLookupCaches } from "./lookups"
import {
  authWithPassword,
  publishBlockedReason,
  startSignInSession,
  validateAuthToken,
  waitForSignIn,
  type TokenValidation,
} from "./pbClient"
import { fetchProjectsFromApi, resolveProjectForPublish } from "./planLimits"
import {
  createBackendPayload,
  findDuplicateFrameNames,
  formatDuplicateFrameNamesMessage,
  isPublishableFrame,
} from "./publish"
import { apiBase, checkServer, loadServer, loadToken, normalizeServerUrl, saveServer, saveToken } from "./server"
import { syncComponents } from "./syncComponents"
import { syncFoundations } from "./syncFoundations"
import { uploadData } from "./upload"

figma.showUI(__html__, { width: 400, height: 600, themeColors: true })

function send(message: MainToUi) {
  figma.ui.postMessage(message)
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

// ── Selection ───────────────────────────────────────────────────────────────

function postSelectionChanged() {
  const frames = figma.currentPage.selection.filter(isPublishableFrame)
  send({ type: "SELECTION_CHANGED", count: frames.length, duplicateNames: findDuplicateFrameNames(frames) })
}
figma.on("selectionchange", postSelectionChanged)
postSelectionChanged()

// ── Auth ────────────────────────────────────────────────────────────────────

type SignedIn = Extract<TokenValidation, { ok: true }>

function signedInState(check: SignedIn): AuthState {
  return { signedIn: true, displayName: check.displayName, canPublish: check.canPublish }
}

/** Stores a successful sign-in and tells the UI. */
async function finishSignIn(check: TokenValidation) {
  if (!check.ok) {
    send({ type: "AUTH", auth: { signedIn: false, error: check.error } })
    return
  }
  await saveToken(check.token)
  send({ type: "AUTH", auth: signedInState(check) })
}

/** Checks the stored token (refreshing it) and reports the result to the UI. */
async function reportAuth() {
  const token = await loadToken()
  if (!token) {
    send({ type: "AUTH", auth: { signedIn: false } })
    return
  }
  const check = await validateAuthToken(token)
  if (!check.ok && !check.network) await saveToken(null)
  await finishSignIn(check)
}

/** The signed-in user with a fresh token, or an error the caller shows. */
async function requireSignedIn(): Promise<SignedIn> {
  const token = await loadToken()
  if (!token) throw new Error("Sign in first.")
  const check = await validateAuthToken(token)
  if (!check.ok) {
    if (!check.network) {
      await saveToken(null)
      send({ type: "AUTH", auth: { signedIn: false, error: check.error } })
    }
    throw new Error(check.error)
  }
  if (check.token !== token) await saveToken(check.token)
  return check
}

async function requirePublisher(): Promise<SignedIn> {
  const auth = await requireSignedIn()
  const blocked = publishBlockedReason(auth.role)
  if (blocked) throw new Error(blocked)
  return auth
}

/** The Microsoft sign-in in progress, if any. */
let signIn: { cancelled: boolean; url?: string } | null = null

function cancelSignIn() {
  if (signIn) signIn.cancelled = true
  signIn = null
}

// ── Actions ─────────────────────────────────────────────────────────────────

async function init() {
  const url = await loadServer()
  if (!url) {
    send({ type: "SERVER", server: null, suggested: PRESET_SERVER_URL })
    return
  }
  const check = await checkServer(url)
  send({
    type: "SERVER",
    server: check.ok ? check.info : { url, microsoft: false, password: true },
    suggested: PRESET_SERVER_URL,
    error: check.ok ? undefined : check.error,
  })
  await reportAuth()
}

async function setServer(input: string) {
  const url = normalizeServerUrl(input)
  if (!url) {
    send({ type: "SERVER", server: null, suggested: input, error: "Enter your Design Handoff address, like handoff.example.com." })
    return
  }
  const check = await checkServer(url)
  if (!check.ok) {
    send({ type: "SERVER", server: null, suggested: input, error: check.error })
    return
  }
  await saveServer(url)
  send({ type: "SERVER", server: check.info, suggested: PRESET_SERVER_URL })
  send({ type: "AUTH", auth: { signedIn: false } })
}

async function loginWithMicrosoft(secret: string) {
  cancelSignIn()
  const attempt: { cancelled: boolean; url?: string } = { cancelled: false }
  signIn = attempt
  const started = await startSignInSession(secret)
  if (attempt.cancelled) return
  if (!started.ok) {
    signIn = null
    send({ type: "AUTH", auth: { signedIn: false, error: started.error } })
    return
  }
  attempt.url = started.url
  send({ type: "LOGIN_CODE", code: started.code })
  figma.openExternal(started.url)

  const result = await waitForSignIn(started.id, secret, attempt)
  if (attempt.cancelled) return
  signIn = null
  await finishSignIn(result)
}

async function publish(projectId: string) {
  try {
    if (!projectId) throw new Error("Choose a project first.")
    const auth = await requirePublisher()

    const frames = figma.currentPage.selection.filter(isPublishableFrame)
    if (frames.length === 0) throw new Error("Select at least one frame, component or instance.")
    const duplicateNames = findDuplicateFrameNames(frames)
    if (duplicateNames.length > 0) throw new Error(formatDuplicateFrameNamesMessage(duplicateNames))

    // Check the project still exists before the slow extraction.
    await resolveProjectForPublish({ token: auth.token, selectedProjectId: projectId })

    clearLookupCaches()
    const payload = await createBackendPayload(frames, projectId, (current, total, currentItemName) =>
      send({ type: "PROGRESS", current, total, currentItemName, status: "processing" }),
    )
    const result = await uploadData(payload, auth.token, (current, total, currentItemName) =>
      send({ type: "PROGRESS", current, total, currentItemName, status: "uploading" }),
    )
    clearPendingImages()

    if (!result.success) throw new Error(result.error || "Upload failed.")
    send({
      type: "PUBLISH_COMPLETE",
      success: true,
      uploadedFrames: result.uploadedFrames,
      skippedFrames: result.skippedFrames,
    })
  } catch (err) {
    clearPendingImages()
    const message = errorText(err)
    figma.notify(`❌ ${message}`)
    send({ type: "PUBLISH_COMPLETE", success: false, error: message })
  }
}

async function runFoundationsSync() {
  try {
    const auth = await requirePublisher()
    clearLookupCaches()
    const { fileName, changeLabel } = await syncFoundations(auth.token)
    figma.notify(changeLabel === "no changes" ? `Foundations unchanged for “${fileName}”` : `✅ Foundations synced from “${fileName}” (${changeLabel})`)
    send({ type: "FOUNDATIONS_SYNC_COMPLETE", success: true, fileName, changeLabel })
  } catch (err) {
    const message = errorText(err)
    figma.notify(`❌ ${message}`)
    send({ type: "FOUNDATIONS_SYNC_COMPLETE", success: false, error: message })
  }
}

async function runComponentsSync() {
  try {
    const auth = await requirePublisher()
    clearLookupCaches()
    const result = await syncComponents(auth.token, (current, total, currentItemName) =>
      send({ type: "COMPONENTS_SYNC_PROGRESS", current, total, currentItemName }),
    )
    if (result.failed.length > 0) {
      figma.notify(`⚠️ Synced “${result.fileName}” (${result.changeLabel}); ${result.failed.length} component(s) failed`)
    } else {
      figma.notify(`✅ Components synced from “${result.fileName}” (${result.changeLabel})`)
    }
    send({
      type: "COMPONENTS_SYNC_COMPLETE",
      success: true,
      fileName: result.fileName,
      changeLabel: result.changeLabel,
      failed: result.failed,
    })
  } catch (err) {
    const message = errorText(err)
    figma.notify(`❌ ${message}`)
    send({ type: "COMPONENTS_SYNC_COMPLETE", success: false, error: message })
  }
}

// ── Router ──────────────────────────────────────────────────────────────────

figma.ui.onmessage = async (msg: UiToMain) => {
  switch (msg.type) {
    case "INIT":
      await init()
      break

    case "SET_SERVER":
      await setServer(msg.url)
      break

    case "CHANGE_SERVER": {
      cancelSignIn()
      let previous = ""
      try {
        previous = apiBase()
      } catch {
        /* none set */
      }
      await saveServer(null)
      send({ type: "SERVER", server: null, suggested: previous || PRESET_SERVER_URL })
      send({ type: "AUTH", auth: { signedIn: false } })
      break
    }

    case "LOGIN_MICROSOFT":
      await loginWithMicrosoft(msg.secret)
      break

    case "REOPEN_LOGIN_PAGE":
      if (signIn?.url) figma.openExternal(signIn.url)
      break

    case "LOGIN_PASSWORD": {
      const email = msg.email.trim()
      if (!email || !msg.password) {
        send({ type: "AUTH", auth: { signedIn: false, error: "Enter your email and password." } })
        break
      }
      await finishSignIn(await authWithPassword(email, msg.password))
      break
    }

    case "CANCEL_LOGIN":
      cancelSignIn()
      send({ type: "AUTH", auth: { signedIn: false } })
      break

    case "LOGOUT":
      cancelSignIn()
      await saveToken(null)
      send({ type: "AUTH", auth: { signedIn: false } })
      break

    case "FETCH_PROJECTS":
      try {
        const auth = await requireSignedIn()
        send({ type: "PROJECTS_LOADED", projects: await fetchProjectsFromApi(auth.token) })
      } catch (err) {
        send({ type: "PROJECTS_ERROR", error: errorText(err) })
      }
      break

    case "PUBLISH":
      await publish(msg.projectId)
      break

    case "SYNC_FOUNDATIONS":
      await runFoundationsSync()
      break

    case "SYNC_COMPONENTS":
      await runComponentsSync()
      break

    case "IMAGE_CONVERTED":
      imageConverted(msg.id, msg.bytes)
      break

    case "NOTIFY":
      figma.notify(msg.message)
      break

    case "OPEN_EXTERNAL":
      if (/^https?:\/\//i.test(msg.url.trim())) figma.openExternal(msg.url.trim())
      break
  }
}
