import { compactLayer } from "../compact.js"
import { layerFilter } from "../filter.js"
import { getPb } from "../pb.js"
import type { CodeFormat, Layer, LayerDetail } from "../types.js"
import { codeOptions } from "./shared.js"

export type GetLayerSpecsArgs = {
  layer_id: string
  include_code?: boolean
  code_formats?: CodeFormat[]
}

export async function getLayerSpecs(args: GetLayerSpecsArgs) {
  const layerId = args.layer_id.trim()
  if (!layerId) throw new Error("layer_id is required")
  const options = codeOptions(args, true)
  const pb = getPb()

  let layer: Layer
  try {
    layer = await pb.collection("layers").getOne<Layer>(layerId)
  } catch {
    throw new Error(`Layer not found: ${layerId}`)
  }

  let detail: LayerDetail | undefined
  try {
    detail = await pb
      .collection("layer_details")
      .getFirstListItem<LayerDetail>(layerFilter(layerId))
  } catch {
    detail = undefined
  }

  return {
    layer: {
      frame: layer.frame,
      parent: layer.parent || undefined,
      ...compactLayer(layer, detail, options),
    },
  }
}
