// ─── Frame content fingerprint ─────────────────────────────────────────────
// Used to skip creating a new version when a republish has no design changes.
// Hash covers frame size, layer tree, inspector details (not generated code),
// and the exported PNG bytes.

import type { Frame, FrameDetail, Layer, LayerDetail } from "../types"
import { fnv1aHex, stableStringify } from "./hash"

function layerTreeFingerprint(layers: Layer[]): unknown {
  return layers.map((layer) => ({
    id: layer.id,
    name: layer.name,
    type: layer.type,
    x: layer.x,
    y: layer.y,
    width: layer.width,
    height: layer.height,
    clickable: layer.clickable,
    children: layer.children ? layerTreeFingerprint(layer.children) : [],
  }))
}

function collectLayerIds(layers: Layer[]): string[] {
  const ids: string[] = []
  for (const layer of layers) {
    ids.push(layer.id)
    if (layer.children) ids.push(...collectLayerIds(layer.children))
  }
  return ids
}

function detailsFingerprint(
  layerIds: string[],
  layers: Record<string, LayerDetail>,
): unknown {
  return layerIds.map((id) => {
    const detail = layers[id]
    if (!detail) return { id }
    return {
      id,
      layout: detail.layout ?? null,
      styles: detail.styles ?? null,
      typography: detail.typography ?? null,
      component: detail.component ?? null,
      // Intentionally omit `code` — it's derived and format changes shouldn't
      // force a new version.
    }
  })
}

export function computeFrameContentHash(args: {
  frame: Pick<Frame, "width" | "height" | "pageName">
  detail: Pick<FrameDetail, "layers">
  layers: Record<string, LayerDetail>
  /** `${length}:${fnv1a}` of the exported PNG, see imageFingerprint(). */
  imageFingerprint?: string
}): string {
  const layerIds = collectLayerIds(args.detail.layers)
  const structural = stableStringify({
    width: args.frame.width,
    height: args.frame.height,
    pageName: args.frame.pageName ?? null,
    layers: layerTreeFingerprint(args.detail.layers),
    details: detailsFingerprint(layerIds, args.layers),
  })
  const structHash = fnv1aHex(structural)
  return `v1:${args.imageFingerprint ?? "0:none"}:${structHash}`
}

export function imageFingerprint(png: Uint8Array): string {
  return `${png.length}:${fnv1aHex(png)}`
}
