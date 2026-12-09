import { currentFileToken } from "./file-access"
import { pb } from "./pocketbase"
import type { Frame, Project } from "./types"

/** Build an absolute PocketBase file URL. `filename` must be the stored file
 *  name (e.g. `frame.image`), not the field key. Adds the file token when the
 *  server keeps files private. */
export function fileUrl(
  record: { id: string; collectionId: string },
  filename: string,
  thumb?: string,
): string {
  const query: Record<string, string> = {}
  if (thumb) query.thumb = thumb
  const token = currentFileToken()
  if (token) query.token = token
  return pb.files.getURL(record, filename, query)
}

/** Thumb sizes allowed on each file field (see pb_migrations). */
const FRAME_PREVIEW_THUMB = "800x0"
const PROJECT_PREVIEW_THUMB = "800x0"
const COMPONENT_PREVIEW_THUMB = "480x0"

/** Resolve a frame's display image — external URL first, then PocketBase file.
 *  `preview` requests the downscaled thumb for cards instead of the full export. */
export function frameImageSrc(frame: Frame, { preview = false } = {}): string {
  const thumb = preview ? FRAME_PREVIEW_THUMB : undefined
  if (frame.image_url) return frame.image_url
  if (frame.image) return fileUrl(frame, frame.image, thumb)
  if (frame.thumbnail_url) return frame.thumbnail_url
  if (frame.thumbnail) return fileUrl(frame, frame.thumbnail, thumb)
  return "/placeholder.svg"
}

/** Preview image for a synced library component. `preview` asks for the
 *  480px-wide thumb used in grids and lists. */
export function libraryComponentPreviewSrc(
  component: { id: string; collectionId: string; preview?: string },
  { preview = false } = {},
): string | undefined {
  if (!component.preview) return undefined
  return fileUrl(component, component.preview, preview ? COMPONENT_PREVIEW_THUMB : undefined)
}

/** Preview image for a library component variant. */
export function libraryComponentVariantPreviewSrc(
  variant: { id: string; collectionId: string; preview?: string },
  { preview = false } = {},
): string | undefined {
  if (!variant.preview) return undefined
  return fileUrl(variant, variant.preview, preview ? COMPONENT_PREVIEW_THUMB : undefined)
}

/** Same resolution order for project thumbnails, as an 800px-wide thumb. */
export function projectThumbnailSrc(project: Project): string | undefined {
  if (project.thumbnail_url) return project.thumbnail_url
  if (project.thumbnail) return fileUrl(project, project.thumbnail, PROJECT_PREVIEW_THUMB)
  return undefined
}
