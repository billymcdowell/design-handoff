import { useMemo } from "react"
import { useParams, useSearchParams } from "react-router"
import FrameViewerPage from "@/features/frames/components/frame-viewer-page"
import {
  useFrame,
  useLayers,
  useFrameVersions,
  useLatestFramesByProject,
  useLayerPaddingMap,
  useProjectSections,
} from "@/hooks/data"
import type { LayerDetailSummary } from "@/lib/api"
import { framesInProjectOrder } from "@/lib/frame-utils"
import type { Frame, Layer, Section } from "@/lib/types"

// Shared empty values, so memoized values in the viewer don't recompute on
// every render while data loads.
const NO_LAYERS: Layer[] = []
const NO_FRAMES: Frame[] = []
const NO_SECTIONS: Section[] = []
const NO_DETAILS: Record<string, LayerDetailSummary> = {}

export default function FrameViewerRoute() {
  const { frameId } = useParams<{ frameId: string }>()
  const [searchParams] = useSearchParams()
  const { data: frame, isLoading: frameLoading } = useFrame(frameId)
  // Links trimmed to /frame/{id} still know their project from the record.
  const projectId = searchParams.get("projectId") || frame?.project || ""
  const { data: layers = NO_LAYERS } = useLayers(frameId)
  const { data: frameVersions = NO_FRAMES, refetch: refetchVersions } = useFrameVersions(
    projectId,
    frame?.name
  )
  const { data: allFrames = NO_FRAMES } = useLatestFramesByProject(projectId)
  const { data: sections = NO_SECTIONS } = useProjectSections(projectId)
  const { data: layerDetailsMap = NO_DETAILS } = useLayerPaddingMap(frameId)
  const frameWithLayers = useMemo(() => (frame ? { ...frame, layers } : null), [frame, layers])
  const projectScreens = useMemo(
    () => framesInProjectOrder(allFrames, sections),
    [allFrames, sections],
  )

  if (frameLoading) return <div className="text-muted-foreground p-8">Loading frame…</div>
  if (!frameWithLayers) return <div className="text-muted-foreground p-8">Frame not found</div>

  return (
    <FrameViewerPage
      frame={frameWithLayers}
      frameId={frameId!}
      projectId={projectId}
      layerDetailsMap={layerDetailsMap}
      frameVersions={frameVersions}
      onVersionsChange={refetchVersions}
      projectScreens={projectScreens}
    />
  )
}
