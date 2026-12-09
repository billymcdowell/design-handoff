// ─── Messages between the UI iframe and the main thread ───────────────────
// The main thread owns the server URL and the auth token; the UI only shows
// state and asks for actions.

import type { Project, UploadedFrameLink } from "./types"

export interface ServerInfo {
  url: string
  /** Microsoft sign-in is set up on this server. */
  microsoft: boolean
  /** Email and password sign-in is enabled. */
  password: boolean
}

export type AuthState =
  | { signedIn: false; error?: string }
  | { signedIn: true; displayName: string; canPublish: boolean }

export type UiToMain =
  | { type: "INIT" }
  | { type: "SET_SERVER"; url: string }
  | { type: "CHANGE_SERVER" }
  | { type: "LOGIN_MICROSOFT"; secret: string }
  | { type: "REOPEN_LOGIN_PAGE" }
  | { type: "LOGIN_PASSWORD"; email: string; password: string }
  | { type: "CANCEL_LOGIN" }
  | { type: "LOGOUT" }
  | { type: "FETCH_PROJECTS" }
  | { type: "PUBLISH"; projectId: string }
  | { type: "SYNC_FOUNDATIONS" }
  | { type: "SYNC_COMPONENTS" }
  | { type: "NOTIFY"; message: string }
  | { type: "OPEN_EXTERNAL"; url: string }
  | { type: "IMAGE_CONVERTED"; id: number; bytes: Uint8Array | null }

export type MainToUi =
  | { type: "SELECTION_CHANGED"; count: number; duplicateNames: string[] }
  | { type: "SERVER"; server: ServerInfo | null; suggested: string; error?: string }
  | { type: "AUTH"; auth: AuthState }
  | { type: "LOGIN_CODE"; code: string }
  | { type: "PROJECTS_LOADED"; projects: Project[] }
  | { type: "PROJECTS_ERROR"; error: string }
  | {
      type: "PROGRESS"
      current: number
      total: number
      currentItemName: string
      status: "processing" | "uploading"
    }
  | {
      type: "PUBLISH_COMPLETE"
      success: boolean
      error?: string
      uploadedFrames?: UploadedFrameLink[]
      skippedFrames?: string[]
    }
  | { type: "FOUNDATIONS_SYNC_COMPLETE"; success: boolean; error?: string; fileName?: string; changeLabel?: string }
  | { type: "COMPONENTS_SYNC_PROGRESS"; current: number; total: number; currentItemName: string }
  | {
      type: "COMPONENTS_SYNC_COMPLETE"
      success: boolean
      error?: string
      fileName?: string
      changeLabel?: string
      /** Components that failed; the rest were saved. */
      failed?: string[]
    }
  /** Ask the UI to re-encode a PNG (the main thread has no canvas). */
  | { type: "CONVERT_IMAGE"; id: number; bytes: Uint8Array; mime: "image/webp"; quality: number }
