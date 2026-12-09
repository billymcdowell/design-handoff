import { memo } from "react"
import { LAYER_ID_ATTRIBUTE } from "@/features/frames/layer-hit"
import type { Layer } from "@/lib/types"
import { cn } from "@/lib/utils"

/**
 * One clickable box per layer. The boxes carry no handlers: the canvas
 * handles clicks and hover for all of them, and hover styling is CSS only, so
 * moving the pointer doesn't re-render hundreds of boxes.
 */
export const LayerOverlays = memo(function LayerOverlays({
  layers,
  selectedId,
  menuHoveredId,
  highlightedIds,
}: {
  layers: Layer[]
  selectedId: string | null
  menuHoveredId: string | null
  highlightedIds: Set<string> | null
}) {
  return layers.map((layer) => {
    const isSelected = selectedId === layer.id
    const isMenuHovered = menuHoveredId === layer.id
    const isComponentMatch = highlightedIds?.has(layer.id) ?? false
    return (
      <div
        key={layer.id}
        {...{ [LAYER_ID_ATTRIBUTE]: layer.id }}
        className={cn(
          "absolute transition-colors",
          isSelected
            ? "z-10 bg-blue-500/10 ring-2 ring-blue-500"
            : isMenuHovered
              ? "z-10 bg-yellow-400/20 ring-2 ring-yellow-400"
              : isComponentMatch
                ? "z-10 bg-violet-500/15 ring-2 ring-violet-500"
                : "hover:bg-blue-400/5 hover:ring-2 hover:ring-blue-400/50",
          layer.type === "TEXT" ? "cursor-text" : "cursor-pointer",
        )}
        style={{
          left: layer.x || 0,
          top: layer.y || 0,
          width: layer.width || 0,
          height: layer.height || 0,
        }}
        title={layer.type === "TEXT" ? "Double-click to copy text" : undefined}
      />
    )
  })
})
