import { useState } from "react"
import { frameImageSrc } from "@/lib/files"
import type { Frame } from "@/lib/types"

/**
 * The frame's screenshot at design size. Shows the small preview (usually
 * cached from the project page) until the full export has loaded, so large
 * screens don't sit blank while several megabytes download.
 */
export function FrameImage({
  frame,
  width,
  height,
}: {
  frame: Frame
  width: number
  height: number
}) {
  const fullSrc = frameImageSrc(frame)
  const previewSrc = frameImageSrc(frame, { preview: true })
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null)
  const showPreview = previewSrc !== fullSrc && loadedSrc !== fullSrc
  const style = { width, height }
  const className = "pointer-events-none block max-w-none select-none"

  return (
    <>
      {showPreview && (
        <img
          src={previewSrc}
          alt=""
          aria-hidden
          draggable={false}
          className={`${className} absolute inset-0`}
          style={style}
        />
      )}
      <img
        src={fullSrc}
        alt={frame.name}
        draggable={false}
        decoding="async"
        className={`${className} relative`}
        style={style}
        onLoad={() => setLoadedSrc(fullSrc)}
      />
    </>
  )
}
