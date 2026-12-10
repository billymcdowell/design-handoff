import { layerTree } from "../compact.js"
import { frameLayersFilter } from "../filter.js"
import { getPb } from "../pb.js"
import type { CodeFormat, Frame, Layer, Project } from "../types.js"
import { parseFrameUrl } from "../url.js"
import { codeOptions, fetchFrameImage, fetchLayerDetailsMap } from "./shared.js"

export type GetDesignSpecsArgs = {
  url?: string
  frame_id?: string
  include_code?: boolean
  code_formats?: CodeFormat[]
  include_image?: boolean
}

export async function getDesignSpecs(args: GetDesignSpecsArgs) {
  const frameId = resolveFrameId(args)
  // Code for every layer is most of the payload, and the specs carry the
  // same values; get_layer_specs returns code for one layer.
  const options = codeOptions(args, false)
  const pb = getPb()

  let frame: Frame
  try {
    frame = await pb.collection("frames").getOne<Frame>(frameId, {
      expand: "project",
      fields: "*,expand.project.id,expand.project.name",
    })
  } catch {
    throw new Error(`Frame not found: ${frameId}`)
  }

  const [layers, details, image] = await Promise.all([
    pb.collection("layers").getFullList<Layer>({
      filter: frameLayersFilter(frameId),
      fields: "id,name,type,parent,x,y,width,height,sort_order",
      batch: 1000,
    }),
    fetchLayerDetailsMap(frameId, options),
    args.include_image === false ? Promise.resolve(null) : fetchFrameImage(frame),
  ])

  const project: Pick<Project, "id" | "name"> | undefined = frame.expand?.project
    ? { id: frame.expand.project.id, name: frame.expand.project.name }
    : undefined

  return {
    specs: {
      frame: {
        id: frame.id,
        name: frame.name,
        width: frame.width,
        height: frame.height,
        project: project ?? frame.project,
        page: frame.page_name || undefined,
        figma_url: frame.figma_url || undefined,
      },
      layer_count: layers.length,
      layers: layerTree(layers, details, options),
    },
    image,
  }
}

function resolveFrameId(args: GetDesignSpecsArgs): string {
  if (args.frame_id?.trim()) {
    return args.frame_id.trim()
  }
  if (args.url?.trim()) {
    return parseFrameUrl(args.url).frameId
  }
  throw new Error("Provide either url or frame_id")
}
