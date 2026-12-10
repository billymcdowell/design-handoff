import type { CodeFormat, Frame, LayerDetail } from "../types.js"
import { escapeFilterValue } from "../filter.js"
import { getPb } from "../pb.js"

export const ALL_CODE_FORMATS: CodeFormat[] = ["css", "tailwind", "react"]

export function codeOptions(
  args: { include_code?: boolean; code_formats?: CodeFormat[] },
  includeByDefault: boolean,
) {
  return {
    includeCode: args.include_code ?? includeByDefault,
    codeFormats: args.code_formats?.length ? args.code_formats : ALL_CODE_FORMATS,
  }
}

/** Every layer's specs in a frame, in one query, keyed by layer id. */
export async function fetchLayerDetailsMap(
  frameId: string,
  options: { includeCode: boolean },
): Promise<Map<string, LayerDetail>> {
  const fields = ["layer", "layout", "styles", "typography", "component"]
  if (options.includeCode) fields.push("code")
  const details = await getPb().collection("layer_details").getFullList<LayerDetail>({
    filter: `layer.frame = "${escapeFilterValue(frameId)}"`,
    fields: fields.join(","),
    batch: 1000,
  })
  return new Map(details.map((detail) => [detail.layer, detail]))
}

/** Claude reads images up to 5 MB; stay well under that after base64. */
const MAX_IMAGE_BYTES = 3_500_000
/** Largest first. Both are listed as thumbs on frames.image, so PocketBase
 *  resizes rather than sending the full 2× export. */
const IMAGE_THUMBS = ["1568x1568f", "800x0"]

/**
 * The screen image as MCP image content, or null when the frame has no
 * uploaded image or it can't be read. Asks for a file token, so it works
 * when files are private (DH_PRIVATE_FILES).
 */
export async function fetchFrameImage(
  frame: Frame,
): Promise<{ type: "image"; data: string; mimeType: string } | null> {
  if (!frame.image) return null
  const pb = getPb()
  try {
    const token = await pb.files.getToken()
    for (const thumb of IMAGE_THUMBS) {
      const res = await fetch(pb.files.getURL(frame, frame.image, { thumb, token }))
      if (!res.ok) return null
      const mimeType = (res.headers.get("content-type") ?? "").split(";")[0].trim()
      if (!/^image\/(png|jpeg|gif|webp)$/.test(mimeType)) return null
      const bytes = Buffer.from(await res.arrayBuffer())
      if (bytes.length <= MAX_IMAGE_BYTES) {
        return { type: "image", data: bytes.toString("base64"), mimeType }
      }
    }
  } catch {
    // The specs are still useful without the picture.
  }
  return null
}
