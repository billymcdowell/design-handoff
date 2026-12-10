import { memo } from "react"
import { LAYER_ID_ATTRIBUTE } from "@/features/frames/layer-hit"
import type { Layer } from "@/lib/types"
import { cn } from "@/lib/utils"

/**
 * One clickable box per layer. The boxes carry no handlers: the canvas
 * handles clicks and hover for all of them, and hover styling is CSS only, so
 * moving the pointer doesn't re-render hundreds of boxes.
 *
 * Boxes keep the layer order, so a child sits above its parent and can be
 * clicked. Outlines for the selected, menu-hovered and matching layers are
 * drawn above every box but take no clicks; raising the selected box itself
 * would cover its children.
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
  const marked = layers.filter(
    (layer) =>
      layer.id === selectedId || layer.id === menuHoveredId || (highlightedIds?.has(layer.id) ?? false),
  )
  return (
    <>
      {layers.map((layer) => (
        <div
          key={layer.id}
          {...{ [LAYER_ID_ATTRIBUTE]: layer.id }}
          className={cn(
            "absolute transition-colors hover:bg-blue-400/5 hover:ring-2 hover:ring-blue-400/50",
            layer.type === "TEXT" ? "cursor-text" : "cursor-pointer",
          )}
          style={boxStyle(layer)}
          title={layer.type === "TEXT" ? "Double-click to copy text" : undefined}
        />
      ))}
      {marked.map((layer) => (
        <div
          key={`outline-${layer.id}`}
          aria-hidden
          className={cn(
            "pointer-events-none absolute z-10",
            layer.id === selectedId
              ? "bg-blue-500/10 ring-2 ring-blue-500"
              : layer.id === menuHoveredId
                ? "bg-yellow-400/20 ring-2 ring-yellow-400"
                : "bg-violet-500/15 ring-2 ring-violet-500",
          )}
          style={boxStyle(layer)}
        />
      ))}
    </>
  )
})

function boxStyle(layer: Layer) {
  return {
    left: layer.x || 0,
    top: layer.y || 0,
    width: layer.width || 0,
    height: layer.height || 0,
  }
}
