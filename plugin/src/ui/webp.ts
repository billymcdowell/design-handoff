// ─── Re-encode images for the main thread ───────────────────────────────────
// The main thread can't use a canvas, so it sends PNG exports here and gets
// WebP back (or null when this browser can't encode WebP).

import type { MainToUi } from "../messages"
import { post } from "./bridge"

export async function convertImage(message: Extract<MainToUi, { type: "CONVERT_IMAGE" }>) {
  let bytes: Uint8Array | null = null
  try {
    const bitmap = await createImageBitmap(new Blob([message.bytes as BlobPart], { type: "image/png" }))
    const canvas = document.createElement("canvas")
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext("2d")
    if (context) {
      context.drawImage(bitmap, 0, 0)
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, message.mime, message.quality))
      // Browsers without a WebP encoder silently return PNG.
      if (blob && blob.type === message.mime) bytes = new Uint8Array(await blob.arrayBuffer())
    }
    bitmap.close()
    canvas.width = 0
    canvas.height = 0
  } catch {
    bytes = null
  }
  post({ type: "IMAGE_CONVERTED", id: message.id, bytes })
}
