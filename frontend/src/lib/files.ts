import { pb } from "./pocketbase"
import type { Frame, Project } from "./types"

/** Build an absolute PocketBase file URL. `filename` must be the stored file
 *  name (e.g. `frame.image`), not the field key. */
export function fileUrl(
  record: { id: string; collectionId: string },
  filename: string,
  thumb?: string,
): string {
  return pb.files.getURL(record, filename, thumb ? { thumb } : undefined)
}

/** Thumb size allowed on `frames.image` / `frames.thumbnail` (see pb_migrations). */
const FRAME_PREVIEW_THUMB = "800x0"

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

/** Preview image for a synced library component. */
export function libraryComponentPreviewSrc(
  component: { id: string; collectionId: string; preview?: string },
): string | undefined {
  if (!component.preview) return undefined
  return fileUrl(component, component.preview)
}

/** Preview image for a library component variant. */
export function libraryComponentVariantPreviewSrc(
  variant: { id: string; collectionId: string; preview?: string },
): string | undefined {
  if (!variant.preview) return undefined
  return fileUrl(variant, variant.preview)
}

/** Same resolution order for project thumbnails. */
export function projectThumbnailSrc(project: Project): string | undefined {
  if (project.thumbnail_url) return project.thumbnail_url
  if (project.thumbnail) return fileUrl(project, project.thumbnail)
  return undefined
}
