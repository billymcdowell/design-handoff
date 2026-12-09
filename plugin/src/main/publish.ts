/// <reference types="@figma/plugin-typings" />

// ─── Publish pipeline: Figma selection → BackendPayload ────────────────────

import { FRAME_PROCESSING_CONCURRENCY, MAX_FILE_SIZE, PLACEHOLDER_THUMBNAIL } from "../constants"
import type {
  BackendPayload,
  Frame,
  FrameDetail,
  Layer,
  LayerDetail,
  Project,
} from "../types"
import { runWithConcurrency } from "./concurrency"
import {
  isNodeVisibleInFrame,
  nodeToLayer,
  nodeToLayerDetail,
} from "./cssEngine"
import { imageFingerprint } from "./frameContentHash"
import { convertToWebp } from "./imageConvert"
import { clearPendingImages, setPendingImage } from "./imageStore"

const VALID_FRAME_TYPES = ["FRAME", "COMPONENT", "INSTANCE"]

export function isPublishableFrame(node: SceneNode): boolean {
  return VALID_FRAME_TYPES.includes(node.type)
}

/**
 * Names that appear more than once among the given frames (exact match).
 * Used to block a multi-select publish that would create multiple versions
 * under the same screen name.
 */
export function findDuplicateFrameNames(frames: SceneNode[]): string[] {
  const counts = new Map<string, number>()
  for (const frame of frames) {
    counts.set(frame.name, (counts.get(frame.name) ?? 0) + 1)
  }
  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([name]) => name)
}

/** Human-readable publish block when selected frames share names. */
export function formatDuplicateFrameNamesMessage(names: string[]): string {
  if (names.length === 0) return ""
  const quoted = names.map((name) => `"${name || "(unnamed)"}"`).join(", ")
  if (names.length === 1) {
    return `The frame name ${quoted} is used more than once. Rename frames so each name is unique before publishing.`
  }
  return `These frame names are used more than once: ${quoted}. Rename frames so each name is unique before publishing.`
}

/** Walk parents until a PAGE node is found. */
export function resolvePageName(node: BaseNode): string | undefined {
  let current: BaseNode | null = node
  while (current) {
    if (current.type === "PAGE") return current.name
    current = current.parent
  }
  return undefined
}

type ProgressFn = (current: number, total: number, message: string) => void

// ── Frame image export ──────────────────────────────────────────────────────

/** Largest side and pixel count we export; beyond this browsers can't decode or re-encode reliably. */
const MAX_EXPORT_SIDE = 16_384
const MAX_EXPORT_PIXELS = 64_000_000
const PREFERRED_SCALE = 2
const MIN_SCALE = 0.25

export interface ExportedFrameImage {
  bytes: Uint8Array
  contentType: "image/png" | "image/webp"
  /** Fingerprint of the PNG export, stable across encoders. */
  fingerprint: string
  scale: number
}

/**
 * Exports the frame at 2× where possible. Tries WebP first (much smaller)
 * and keeps PNG when WebP isn't available or isn't smaller, stepping the
 * scale down only when the file would exceed MAX_FILE_SIZE.
 */
export async function exportFrameImage(frame: SceneNode): Promise<ExportedFrameImage> {
  const width = Math.max(frame.width, 1)
  const height = Math.max(frame.height, 1)
  let scale = Math.min(
    PREFERRED_SCALE,
    MAX_EXPORT_SIDE / Math.max(width, height),
    Math.sqrt(MAX_EXPORT_PIXELS / (width * height)),
  )

  for (;;) {
    const png = await (frame as ExportMixin).exportAsync({ format: "PNG", constraint: { type: "SCALE", value: scale } })
    const webp = await convertToWebp(png)
    const best = webp && webp.length < png.length
      ? { bytes: webp, contentType: "image/webp" as const }
      : { bytes: png, contentType: "image/png" as const }
    if (best.bytes.length <= MAX_FILE_SIZE) {
      return { ...best, fingerprint: imageFingerprint(png), scale }
    }
    const next = Math.max(MIN_SCALE, scale * Math.sqrt(MAX_FILE_SIZE / best.bytes.length) * 0.9)
    if (scale <= MIN_SCALE || next >= scale) {
      const mb = (best.bytes.length / (1024 * 1024)).toFixed(1)
      throw new Error(
        `“${frame.name}” is too large to upload (${mb} MB at ${Math.round(scale * 100)}%). Split it into smaller frames.`,
      )
    }
    scale = next
  }
}

// 9.6 ── processLayerDetailsRecursively ──────────────────────────────────────
async function processLayerDetailsRecursively(
  node: SceneNode,
  parentFrame: SceneNode,
  sink: Record<string, LayerDetail>,
): Promise<void> {
  if (!isNodeVisibleInFrame(node, parentFrame)) return

  const layerDetail = await nodeToLayerDetail(node, parentFrame)
  if (layerDetail) sink[layerDetail.id] = layerDetail

  if ("children" in node && node.children.length > 0) {
    await Promise.all(
      node.children.map((child) =>
        processLayerDetailsRecursively(child, parentFrame, sink),
      ),
    )
  }
}

interface FrameProcessingResult {
  frameEntry: Frame
  frameDetail: FrameDetail
}

// 9.4 ── createBackendPayload ────────────────────────────────────────────────
export async function createBackendPayload(
  frames: SceneNode[],
  selectedProjectId: string,
  onProgress?: ProgressFn,
): Promise<BackendPayload> {
  if (frames.length === 0) throw new Error("No frames selected")

  clearPendingImages()

  // Build file URL (prefer current /design/ deep-link format).
  const fileKey = figma.fileKey
  let fileUrl: string
  if (fileKey) {
    fileUrl = `https://www.figma.com/design/${fileKey}`
  } else {
    console.warn(
      "File not saved to Figma servers — using placeholder file URL.",
    )
    fileUrl = "https://www.figma.com/design/unknown"
  }

  const project: Project = {
    id: selectedProjectId,
    name: figma.root.name || "Untitled Project",
    thumbnail: PLACEHOLDER_THUMBNAIL,
    figmaFileUrl: fileUrl,
    frameCount: frames.length,
    lastUpdated: new Date().toISOString(),
    createdBy: "Figma User",
  }

  const projectFrames: Frame[] = []
  const framesDetail: Record<string, FrameDetail> = {}
  const layersDetail: Record<string, LayerDetail> = {}
  const validFrames = frames.filter(isPublishableFrame)
  const totalSteps = validFrames.length
  let done = 0

  // Reading text properties doesn't need fonts loaded, so none are.
  const frameProcessingResults: FrameProcessingResult[] = await runWithConcurrency(
    validFrames,
    async (frame, index): Promise<FrameProcessingResult> => {
      onProgress?.(done, totalSteps, `Processing ${frame.name} (${index + 1}/${validFrames.length})...`)

      const frameId = `frame_${frame.id.replace(/[:;]/g, "_")}`
      const frameUrl = `${fileUrl}?node-id=${frame.id.replace(/[:;]/g, "-")}`
      const thumbnail = `/placeholder.svg?height=${Math.round(
        frame.height,
      )}&width=${Math.round(frame.width)}`
      const image = await exportFrameImage(frame)
      const extension = image.contentType === "image/webp" ? "webp" : "png"
      const fileName = `${frame.name.replace(/[^a-z0-9]/gi, "_")}_${frame.id.replace(/[:;]/g, "_")}.${extension}`
      setPendingImage(frameId, { bytes: image.bytes, fileName, contentType: image.contentType, fingerprint: image.fingerprint })

      const pageName = resolvePageName(frame)

      const frameEntry: Frame = {
        id: frameId,
        name: frame.name,
        width: Math.round(frame.width),
        height: Math.round(frame.height),
        thumbnail,
        figmaUrl: frameUrl,
        ...(pageName ? { pageName } : {}),
      }

      let layers: Layer[] = []
      if ("children" in frame && frame.children.length > 0) {
        const visibleChildren = frame.children.filter((child) =>
          isNodeVisibleInFrame(child, frame),
        )
        layers = visibleChildren
          .map((child) => nodeToLayer(child, frame))
          .filter((l): l is Layer => l !== null)
        await Promise.all(
          visibleChildren.map((child) =>
            processLayerDetailsRecursively(child, frame, layersDetail),
          ),
        )
      }

      const frameDetail: FrameDetail = {
        ...frameEntry,
        imageUrl: `__PENDING_UPLOAD__${frameId}`,
        layers,
      }

      done++
      return { frameEntry, frameDetail }
    },
    FRAME_PROCESSING_CONCURRENCY,
  )

  // Combine results (images are attached during the upload step, straight to
  // the frames.image file field — no separate upload endpoint).
  for (const result of frameProcessingResults) {
    projectFrames.push(result.frameEntry)
    framesDetail[result.frameEntry.id] = result.frameDetail
  }

  onProgress?.(totalSteps, totalSteps, "Design serialized.")

  return {
    project,
    projectFrames: { projectId: selectedProjectId, frames: projectFrames },
    frames: framesDetail,
    layers: layersDetail,
  }
}
