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
import { framesInProjectOrder } from "@/lib/frame-utils"

export default function FrameViewerRoute() {
  const { frameId } = useParams<{ frameId: string }>()
  const [searchParams] = useSearchParams()
  const { data: frame, isLoading: frameLoading } = useFrame(frameId)
  // Links trimmed to /frame/{id} still know their project from the record.
  const projectId = searchParams.get("projectId") || frame?.project || ""
  const { data: layers = [] } = useLayers(frameId)
  const { data: frameVersions = [], refetch: refetchVersions } = useFrameVersions(
    projectId,
    frame?.name
  )
  const { data: allFrames = [] } = useLatestFramesByProject(projectId)
  const { data: sections = [] } = useProjectSections(projectId)
  const { data: layerDetailsMap = {} } = useLayerPaddingMap(frameId)

  if (frameLoading) return <div className="text-muted-foreground p-8">Loading frame…</div>
  if (!frame) return <div className="text-muted-foreground p-8">Frame not found</div>

  return (
    <FrameViewerPage
      frame={{ ...frame, layers: layers ?? [] }}
      frameId={frameId!}
      projectId={projectId}
      layerDetailsMap={layerDetailsMap ?? {}}
      frameVersions={frameVersions ?? []}
      onVersionsChange={refetchVersions}
      projectScreens={framesInProjectOrder(allFrames ?? [], sections ?? [])}
    />
  )
}
