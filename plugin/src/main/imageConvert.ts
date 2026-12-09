/// <reference types="@figma/plugin-typings" />

// ─── PNG → WebP through the UI iframe ───────────────────────────────────────
// The main thread has no canvas, so the UI re-encodes images. WebP screens
// are usually several times smaller than PNG, which keeps 2× exports under
// the upload limit. Resolves null when the browser can't encode WebP.

import type { MainToUi } from "../messages"

const pending = new Map<number, (bytes: Uint8Array | null) => void>()
let nextId = 1

const TIMEOUT_MS = 30_000

export function convertToWebp(bytes: Uint8Array, quality = 0.9): Promise<Uint8Array | null> {
  const id = nextId++
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      resolve(null)
    }, TIMEOUT_MS)
    pending.set(id, (result) => {
      clearTimeout(timer)
      resolve(result)
    })
    const message: MainToUi = { type: "CONVERT_IMAGE", id, bytes, mime: "image/webp", quality }
    figma.ui.postMessage(message)
  })
}

/** Called for the UI's IMAGE_CONVERTED reply. */
export function imageConverted(id: number, bytes: Uint8Array | null): void {
  const resolve = pending.get(id)
  pending.delete(id)
  resolve?.(bytes)
}
