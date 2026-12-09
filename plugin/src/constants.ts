// ─── Shared constants (imported by both main and UI bundles) ──────────────

// clientStorage keys.
export const STORAGE_KEY_SERVER = "designHandoffServer"
export const STORAGE_KEY_TOKEN = "designHandoffToken"
/** Token key used before the server URL became a runtime setting. */
export const LEGACY_STORAGE_KEY_TOKEN = "speclyToken"

// Image export. The server accepts frame images up to 20 MB
// (migration 1786382900); stay under that with room for the request.
export const MAX_FILE_SIZE = 15 * 1024 * 1024

// Concurrency.
export const FRAME_PROCESSING_CONCURRENCY = 3

// Placeholder thumbnail base.
export const PLACEHOLDER_THUMBNAIL = "/placeholder.svg?height=200&width=375"

/**
 * Optional server to suggest on first run (VITE_API_URL at build time).
 * Each person can change it on the sign-in screen, so one build works with
 * any Design Handoff server.
 */
export const PRESET_SERVER_URL: string = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "")

/**
 * Web app origin, when it isn't served by PocketBase itself (local
 * development with Vite on another port). Only used with the preset server.
 */
export const PRESET_APP_URL: string = (import.meta.env.VITE_APP_URL || "").replace(/\/+$/, "")
