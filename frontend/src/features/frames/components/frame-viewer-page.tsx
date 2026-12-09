import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router"
import {
  ArrowLeft,
  Box,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Layers as LayersIcon,
  Link2,
  MessageSquarePlus,
  Minus,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react"
import { FeedbackDialog } from "@/features/feedback/components/feedback-dialog"
import { FrameComponentsPanel } from "@/features/frames/components/frame-components-panel"
import {
  deriveFrameComponentUsages,
  type FrameComponentUsage,
} from "@/features/frames/frame-component-usage"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from "@/components/ui/drawer"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { catalogKeyFor } from "@/features/components/catalog-key"
import { FrameImage } from "./frame-image"
import { Inspector } from "./inspector"
import { LayerOverlays } from "./layer-overlays"
import { layerIdFromEvent } from "@/features/frames/layer-hit"
import { deleteFrame, getLayerDetails, type LayerDetailSummary } from "@/lib/api"
import { frameUploaderLabel } from "@/lib/frame-utils"
import { copyToClipboard } from "@/lib/clipboard"
import { copyShareLink, frameShareUrl } from "@/lib/share"
import { resolveFrameFigmaUrl } from "@/lib/figma-url"
import { toast } from "@/lib/toast"
import { useLibraryComponentsByKeys } from "@/hooks/data"
import { useIsMobile } from "@/hooks/use-mobile"
import type { Frame, Layer } from "@/lib/types"
import { useAuth } from "@/providers/auth-provider"
import { isEditableTarget } from "@/lib/utils"

interface FrameViewerPageProps {
  frame: Frame & { layers: Layer[] }
  frameId: string
  projectId: string
  layerDetailsMap: Record<string, LayerDetailSummary>
  frameVersions: Frame[]
  /** Reload `frameVersions` after one is deleted. */
  onVersionsChange: () => void
  /** Latest frame of every screen, in project page order. */
  projectScreens: Frame[]
}

type RightRailTab = "inspect" | "components"

const ZOOM_MIN = 0.05
const ZOOM_MAX = 5
const ZOOM_STEP = 0.05
/** Widgets that use ←/→ themselves, so screen navigation leaves them alone. */
const ARROW_KEY_WIDGETS =
  '[role="tablist"], [role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]'
/** Canvas inset kept around the frame (matches the canvas `p-8`). */
const CANVAS_PADDING = 64

// ─── Geometry helpers (from spec) ───────────────────────────
function flattenLayers(layers: Layer[]): Layer[] {
  const layerMap = new Map<string, Layer & { children?: Layer[] }>()
  const rootLayers: (Layer & { children?: Layer[] })[] = []
  layers.forEach((layer) => layerMap.set(layer.id, { ...layer }))
  layers.forEach((layer) => {
    const node = layerMap.get(layer.id)!
    if (layer.parent) {
      const parent = layerMap.get(layer.parent)
      if (parent) {
        if (!parent.children) parent.children = []
        parent.children.push(node)
      } else {
        rootLayers.push(node)
      }
    } else {
      rootLayers.push(node)
    }
  })
  const flatten = (nodes: (Layer & { children?: Layer[] })[]): Layer[] =>
    nodes.reduce<Layer[]>((acc, n) => {
      acc.push(n)
      if (n.children) acc.push(...flatten(n.children))
      return acc
    }, [])
  return flatten(rootLayers)
}

function findLayersAtPoint(frameX: number, frameY: number, allLayers: Layer[]): Layer[] {
  return allLayers.filter((layer) => {
    const x = layer.x || 0
    const y = layer.y || 0
    const w = layer.width || 0
    const h = layer.height || 0
    return frameX >= x && frameX <= x + w && frameY >= y && frameY <= y + h
  })
}

function calculateDistance(layer1: Layer, layer2: Layer) {
  const x1 = layer1.x || 0,
    y1 = layer1.y || 0,
    w1 = layer1.width || 0,
    h1 = layer1.height || 0
  const right1 = x1 + w1,
    bottom1 = y1 + h1
  const x2 = layer2.x || 0,
    y2 = layer2.y || 0,
    w2 = layer2.width || 0,
    h2 = layer2.height || 0
  const right2 = x2 + w2,
    bottom2 = y2 + h2
  const gapX = Math.max(0, Math.max(x1, x2) - Math.min(right1, right2))
  const gapY = Math.max(0, Math.max(y1, y2) - Math.min(bottom1, bottom2))
  let point1X: number, point1Y: number, point2X: number, point2Y: number

  if (gapX === 0 && gapY === 0) {
    point1X = x1 + w1 / 2
    point1Y = y1 + h1 / 2
    point2X = x2 + w2 / 2
    point2Y = y2 + h2 / 2
  } else if (gapX === 0) {
    const centerX = (Math.min(right1, right2) + Math.max(x1, x2)) / 2
    if (y1 + h1 <= y2) {
      point1X = centerX
      point1Y = bottom1
      point2X = centerX
      point2Y = y2
    } else {
      point1X = centerX
      point1Y = y1
      point2X = centerX
      point2Y = bottom2
    }
  } else if (gapY === 0) {
    const centerY = (Math.min(bottom1, bottom2) + Math.max(y1, y2)) / 2
    if (x1 + w1 <= x2) {
      point1X = right1
      point1Y = centerY
      point2X = x2
      point2Y = centerY
    } else {
      point1X = x1
      point1Y = centerY
      point2X = right2
      point2Y = centerY
    }
  } else {
    let c1X: number, c1Y: number, c2X: number, c2Y: number
    if (x1 + w1 <= x2) {
      c1X = right1
      if (y1 + h1 <= y2) {
        c1Y = bottom1
        c2X = x2
        c2Y = y2
      } else {
        c1Y = y1
        c2X = x2
        c2Y = bottom2
      }
    } else {
      c1X = x1
      if (y1 + h1 <= y2) {
        c1Y = bottom1
        c2X = right2
        c2Y = y2
      } else {
        c1Y = y1
        c2X = right2
        c2Y = bottom2
      }
    }
    point1X = c1X
    point1Y = c1Y
    point2X = c2X
    point2Y = c2Y
  }
  const deltaX = point2X - point1X,
    deltaY = point2Y - point1Y
  return {
    distance: Math.round(Math.sqrt(deltaX * deltaX + deltaY * deltaY)),
    point1: { x: point1X, y: point1Y },
    point2: { x: point2X, y: point2Y },
  }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function formatDate(date: Date | string) {
  const d = typeof date === "string" ? new Date(date) : date
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export default function FrameViewerPage({
  frame,
  frameId,
  projectId,
  layerDetailsMap,
  frameVersions,
  onVersionsChange,
  projectScreens,
}: FrameViewerPageProps) {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const isMobile = useIsMobile()
  const { canManage } = useAuth()

  const [selectedLayer, setSelectedLayer] = useState<Layer | null>(null)
  const [hoveredLayer, setHoveredLayer] = useState<Layer | null>(null)
  const [zoom, setZoom] = useState(1)
  const [showVersionTimeline, setShowVersionTimeline] = useState(false)
  const [panX, setPanX] = useState(0)
  const [panY, setPanY] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const [deleteVersionId, setDeleteVersionId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [contextMenuOpen, setContextMenuOpen] = useState(false)
  const [contextMenuPosition, setContextMenuPosition] = useState<{ x: number; y: number } | null>(null)
  const [overlappingLayers, setOverlappingLayers] = useState<Layer[]>([])
  const [menuHoveredLayerId, setMenuHoveredLayerId] = useState<string | null>(null)
  const [layerSearch, setLayerSearch] = useState("")
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [rightRailTab, setRightRailTab] = useState<RightRailTab>("inspect")
  const [highlightedGroupKey, setHighlightedGroupKey] = useState<string | null>(null)
  const [mobileComponentsOpen, setMobileComponentsOpen] = useState(false)

  const canvasRef = useRef<HTMLDivElement>(null)
  const highlightMaskId = `component-hl-${frameId}`
  const dragState = useRef<{ active: boolean; startX: number; startY: number; moved: boolean }>({
    active: false,
    startX: 0,
    startY: 0,
    moved: false,
  })

  const baseWidth = frame.width || 800
  const baseHeight = frame.height || 600

  const allLayers = useMemo(() => flattenLayers(frame.layers), [frame.layers])
  const layerById = useMemo(() => new Map(allLayers.map((l) => [l.id, l])), [allLayers])

  // Only the library components this screen uses, not the whole catalog.
  const usedComponentKeys = useMemo(() => {
    const keys = new Set<string>()
    for (const detail of Object.values(layerDetailsMap)) {
      const key = catalogKeyFor(detail.component)
      if (key) keys.add(key)
    }
    return [...keys].sort()
  }, [layerDetailsMap])
  const { data: libraryComponents } = useLibraryComponentsByKeys(usedComponentKeys)

  const componentUsages = useMemo(
    () => deriveFrameComponentUsages(allLayers, layerDetailsMap, libraryComponents),
    [allLayers, layerDetailsMap, libraryComponents],
  )

  // Deep link: ?component=KEY opens the Components tab once per key and
  // highlights the component when the screen's usages have loaded.
  const componentQuery = searchParams.get("component")
  const [appliedComponentQuery, setAppliedComponentQuery] = useState<string | null>(null)
  if (componentQuery && componentQuery !== appliedComponentQuery) {
    setAppliedComponentQuery(componentQuery)
    setRightRailTab("components")
    if (isMobile) setMobileComponentsOpen(true)
  }
  const queryGroupKey = componentQuery
    ? (componentUsages.find((u) => u.catalogKey === componentQuery || u.groupKey === componentQuery)
        ?.groupKey ?? null)
    : null
  const activeGroupKey = highlightedGroupKey ?? queryGroupKey

  const highlightedLayerIds = useMemo(() => {
    if (!activeGroupKey) return null
    const usage = componentUsages.find((u) => u.groupKey === activeGroupKey)
    return usage ? new Set(usage.layerIds) : null
  }, [activeGroupKey, componentUsages])

  const visibleLayers = useMemo(() => {
    if (!layerSearch.trim()) return allLayers
    const q = layerSearch.toLowerCase()
    return allLayers.filter(
      (l) => l.name.toLowerCase().includes(q) || l.type.toLowerCase().includes(q)
    )
  }, [allLayers, layerSearch])

  const isOlderVersion = frameVersions.length > 1 && frameVersions[0]?.id !== frameId

  const screenIndex = projectScreens.findIndex((f) => f.name === frame.name)
  const prevScreen = screenIndex > 0 ? projectScreens[screenIndex - 1] : null
  const nextScreen =
    screenIndex >= 0 && screenIndex < projectScreens.length - 1
      ? projectScreens[screenIndex + 1]
      : null

  const goToScreen = useCallback(
    (screen: Frame | null) => {
      if (screen) navigate(`/frame/${screen.id}?projectId=${projectId}`)
    },
    [navigate, projectId],
  )

  // ← / → step through the project's screens, unless a field, menu or tab list
  // is using the arrows.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
      if (isEditableTarget(e.target)) return
      if (e.target instanceof HTMLElement && e.target.closest(ARROW_KEY_WIDGETS)) {
        return
      }
      goToScreen(e.key === "ArrowLeft" ? prevScreen : nextScreen)
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [goToScreen, prevScreen, nextScreen])

  const clearComponentQuery = useCallback(() => {
    if (!searchParams.has("component")) return
    const next = new URLSearchParams(searchParams)
    next.delete("component")
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])

  // Esc clears the selection and closes the layer picker, as in Figma.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || isEditableTarget(e.target)) return
      if (
        e.target instanceof HTMLElement &&
        e.target.closest('[role="dialog"], [role="alertdialog"]')
      ) {
        return
      }
      setSelectedLayer(null)
      setContextMenuOpen(false)
      setHighlightedGroupKey(null)
      clearComponentQuery()
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [clearComponentQuery])

  const handleComponentUsageSelect = useCallback(
    (usage: FrameComponentUsage | null) => {
      setHighlightedGroupKey(usage?.groupKey ?? null)
      if (!usage) {
        clearComponentQuery()
        return
      }
      if (usage.catalogKey && searchParams.get("component") !== usage.catalogKey) {
        const next = new URLSearchParams(searchParams)
        next.set("component", usage.catalogKey)
        setSearchParams(next, { replace: true })
        setAppliedComponentQuery(usage.catalogKey)
      }
    },
    [clearComponentQuery, searchParams, setSearchParams],
  )

  // Fit frame into the canvas once per frame. The transform node must keep its
  // design-pixel size (never flex-shrink) so layer overlays stay aligned with
  // the screenshot — scale only via the zoom transform.
  const setZoomCentered = useCallback((next: number) => {
    setZoom(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(next * 100) / 100)))
    setPanX(0)
    setPanY(0)
  }, [])

  const zoomToFit = useCallback(() => {
    const el = canvasRef.current
    if (!el || el.clientWidth === 0 || el.clientHeight === 0) return false
    const availW = Math.max(1, el.clientWidth - CANVAS_PADDING)
    const availH = Math.max(1, el.clientHeight - CANVAS_PADDING)
    setZoomCentered(Math.min(1, availW / baseWidth, availH / baseHeight))
    return true
  }, [baseWidth, baseHeight, setZoomCentered])

  useEffect(() => {
    const el = canvasRef.current
    if (!el) return

    let fitted = false
    const ro = new ResizeObserver(() => {
      if (fitted || !zoomToFit()) return
      fitted = true
      ro.disconnect()
    })
    ro.observe(el)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fit once per frame, not when zoomToFit changes
  }, [baseWidth, baseHeight, frameId])

  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const ro = new ResizeObserver(() =>
      setCanvasSize({ width: el.clientWidth, height: el.clientHeight }),
    )
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // How far the frame may pan before an edge leaves the canvas. Panning is
  // available whenever the zoomed frame overflows, so tall frames can be
  // explored below 100%. The pan is clamped as it's drawn, which keeps the
  // frame in view after zooming out or resizing, and recentres it once it fits.
  const panLimitX = Math.max(0, (baseWidth * zoom - (canvasSize.width - CANVAS_PADDING)) / 2)
  const panLimitY = Math.max(0, (baseHeight * zoom - (canvasSize.height - CANVAS_PADDING)) / 2)
  const viewPanX = clamp(panX, -panLimitX, panLimitX)
  const viewPanY = clamp(panY, -panLimitY, panLimitY)
  const frameOverflows = panLimitX > 0 || panLimitY > 0

  const panBy = useCallback(
    (dx: number, dy: number) => {
      setPanX((p) => clamp(clamp(p, -panLimitX, panLimitX) + dx, -panLimitX, panLimitX))
      setPanY((p) => clamp(clamp(p, -panLimitY, panLimitY) + dy, -panLimitY, panLimitY))
    },
    [panLimitX, panLimitY],
  )

  const handleZoomIn = useCallback(
    () => setZoom((z) => Math.min(ZOOM_MAX, Math.round((z + ZOOM_STEP) * 100) / 100)),
    [],
  )
  const handleZoomOut = useCallback(
    () => setZoom((z) => Math.max(ZOOM_MIN, Math.round((z - ZOOM_STEP) * 100) / 100)),
    [],
  )

  // Figma's zoom keys: Shift+1 fits the frame, Shift+0 shows it at 100%, + and - step.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
      if (isEditableTarget(e.target)) return
      if (e.shiftKey && e.code === "Digit1") zoomToFit()
      else if (e.shiftKey && e.code === "Digit0") setZoomCentered(1)
      else if (e.key === "=" || e.key === "+") handleZoomIn()
      else if (e.key === "-" || e.key === "_") handleZoomOut()
      else return
      e.preventDefault()
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [zoomToFit, setZoomCentered, handleZoomIn, handleZoomOut])

  const handleLayerClick = (layer: Layer, e: React.MouseEvent) => {
    e.stopPropagation()
    setHighlightedGroupKey(null)
    clearComponentQuery()
    setRightRailTab("inspect")
    setSelectedLayer((prev) => (prev?.id === layer.id ? prev : layer))
  }

  const handleCanvasClick = () => {
    if (dragState.current.moved) return
    setSelectedLayer(null)
    setContextMenuOpen(false)
    setHighlightedGroupKey(null)
    clearComponentQuery()
  }

  const handleLayerDoubleClick = async (layer: Layer, e: React.MouseEvent) => {
    e.stopPropagation()
    if (layer.type !== "TEXT") return
    let textToCopy = layer.name
    try {
      const details = await getLayerDetails(layer.id)
      const typography = details?.typography
      if (typography) {
        const characters =
          typography.characters || typography.text || typography.content || typography.value
        if (characters && typeof characters === "string" && characters.trim()) {
          if (!textToCopy || characters.length > textToCopy.length || characters !== textToCopy) {
            textToCopy = characters
          }
        }
      }
    } catch {
      /* fall back to layer.name */
    }
    if (textToCopy?.trim()) {
      const ok = await copyToClipboard(textToCopy.trim())
      if (ok) toast.success("Text copied to clipboard")
      else toast.error("Failed to copy")
    }
  }

  // The layer boxes have no handlers of their own; these find the layer an
  // event hit (see LayerOverlays).
  const layerFromEvent = (e: React.SyntheticEvent) => {
    const id = layerIdFromEvent(e)
    return id ? (layerById.get(id) ?? null) : null
  }
  const handleOverlayClick = (e: React.MouseEvent) => {
    const layer = layerFromEvent(e)
    if (layer) handleLayerClick(layer, e)
  }
  const handleOverlayDoubleClick = (e: React.MouseEvent) => {
    const layer = layerFromEvent(e)
    if (layer) void handleLayerDoubleClick(layer, e)
  }
  const handleOverlayHover = (e: React.MouseEvent) => {
    setHoveredLayer(layerFromEvent(e))
  }

  const openLayerPickerAt = (clientX: number, clientY: number) => {
    if (!canvasRef.current) return
    const transformEl = canvasRef.current.querySelector('[data-frame-transform]') as HTMLElement | null
    if (!transformEl) return
    const rect = transformEl.getBoundingClientRect()
    const frameX = (clientX - rect.left) / zoom
    const frameY = (clientY - rect.top) / zoom
    const hits = findLayersAtPoint(frameX, frameY, allLayers)
    if (hits.length > 0) {
      setOverlappingLayers([...hits].reverse())
      setContextMenuPosition({ x: clientX, y: clientY })
      setContextMenuOpen(true)
    }
  }

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    if (dragState.current.moved) return
    openLayerPickerAt(e.clientX, e.clientY)
  }

  // Right-button drag to pan (only when zoomed in).
  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button === 2 && frameOverflows) {
      dragState.current = { active: true, startX: e.clientX, startY: e.clientY, moved: false }
    }
  }
  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragState.current.active) return
    const dx = e.clientX - dragState.current.startX
    const dy = e.clientY - dragState.current.startY
    if (!dragState.current.moved && Math.hypot(dx, dy) < 5) return
    dragState.current.moved = true
    setIsDragging(true)
    dragState.current.startX = e.clientX
    dragState.current.startY = e.clientY
    panBy(dx, dy)
  }
  const endDrag = () => {
    dragState.current.active = false
    setIsDragging(false)
    // clear the moved flag on the next tick so the click handler can read it
    requestAnimationFrame(() => (dragState.current.moved = false))
  }

  const handleWheel = useCallback(
    (e: WheelEvent) => {
      const el = canvasRef.current
      // Trackpad pinch arrives as ctrl+wheel: zoom the canvas around the
      // pointer instead of zooming the whole page.
      if (el && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        const next = clamp(
          Math.round(zoom * Math.pow(2, -e.deltaY / 300) * 100) / 100,
          ZOOM_MIN,
          ZOOM_MAX,
        )
        if (next === zoom) return
        // Frame origin sits centred in the padded canvas, shifted by the pan.
        const rect = el.getBoundingClientRect()
        const pointerX = e.clientX - rect.left
        const pointerY = e.clientY - rect.top
        const originX = (w: number) => (el.clientWidth - w) / 2
        const originY = (h: number) => (el.clientHeight - h) / 2
        const frameX = (pointerX - originX(baseWidth * zoom) - viewPanX) / zoom
        const frameY = (pointerY - originY(baseHeight * zoom) - viewPanY) / zoom
        setZoom(next)
        setPanX(pointerX - originX(baseWidth * next) - frameX * next)
        setPanY(pointerY - originY(baseHeight * next) - frameY * next)
        return
      }
      if (frameOverflows) {
        e.preventDefault()
        panBy(-e.deltaX, -e.deltaY)
      }
    },
    [frameOverflows, panBy, zoom, viewPanX, viewPanY, baseWidth, baseHeight]
  )

  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    el.addEventListener("wheel", handleWheel, { passive: false })
    return () => el.removeEventListener("wheel", handleWheel)
  }, [handleWheel])

  const handleVersionSelect = (versionId: string) => {
    navigate(`/frame/${versionId}?projectId=${projectId}`)
    setShowVersionTimeline(false)
  }

  const confirmDeleteVersion = async () => {
    if (!deleteVersionId) return
    setDeleting(true)
    setDeleteError(null)
    const success = await deleteFrame(deleteVersionId)
    setDeleting(false)
    if (success) {
      const deletedId = deleteVersionId
      setDeleteVersionId(null)
      onVersionsChange()
      if (deletedId === frameId) {
        // Stay on this screen: open the newest remaining version.
        const remaining = frameVersions.find((v) => v.id !== deletedId)
        navigate(
          remaining
            ? `/frame/${remaining.id}?projectId=${projectId}`
            : `/projects/${projectId}`,
          { replace: true },
        )
      }
    } else {
      setDeleteError("Failed to delete frame. Please try again.")
    }
  }

  const distance =
    selectedLayer && hoveredLayer && selectedLayer.id !== hoveredLayer.id
      ? calculateDistance(selectedLayer, hoveredLayer)
      : null

  const hoveredPadding = hoveredLayer ? layerDetailsMap[hoveredLayer.id]?.padding : undefined
  const uploaderLabel = frameUploaderLabel(frame)
  const figmaFileUrl =
    frame.expand?.project?.figma_file_url || frame.figma_url
  const openInFigmaUrl = resolveFrameFigmaUrl(
    frame.figma_url,
    frame.expand?.project?.figma_file_url,
  )

  return (
    <div className="flex h-svh flex-col">
      {/* Header */}
      <header className="bg-background sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b px-3">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Back to project"
          render={<Link to={`/projects/${projectId}`} />}
        >
          <ArrowLeft className="size-4" />
        </Button>
        {!isMobile && <LayersIcon className="text-muted-foreground size-4" />}
        <div className="min-w-0">
          <span className="block truncate text-sm font-medium">{frame.name}</span>
          {(frame.page_name || uploaderLabel) && (
            <span className="text-muted-foreground block truncate text-xs">
              {[frame.page_name, uploaderLabel ? `Uploaded by ${uploaderLabel}` : null]
                .filter(Boolean)
                .join(" · ")}
            </span>
          )}
        </div>

        {!isMobile && projectScreens.length > 1 && screenIndex >= 0 && (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Previous screen"
              title="Previous screen (←)"
              disabled={!prevScreen}
              onClick={() => goToScreen(prevScreen)}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <span className="text-muted-foreground text-xs tabular-nums">
              {screenIndex + 1} / {projectScreens.length}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Next screen"
              title="Next screen (→)"
              disabled={!nextScreen}
              onClick={() => goToScreen(nextScreen)}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        )}

        {/* Phones get icon-only actions so the frame name keeps its room. */}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {openInFigmaUrl && (
            <Button
              variant="outline"
              size={isMobile ? "icon-sm" : "sm"}
              aria-label={isMobile ? "Open in Figma" : undefined}
              render={
                <a href={openInFigmaUrl} target="_blank" rel="noopener noreferrer" />
              }
            >
              <ExternalLink className="size-4" />
              {!isMobile && "Figma"}
            </Button>
          )}
          <Button
            variant="outline"
            size={isMobile ? "icon-sm" : "sm"}
            aria-label={isMobile ? "Feedback" : undefined}
            onClick={() => setFeedbackOpen(true)}
          >
            <MessageSquarePlus className="size-4" />
            {!isMobile && "Feedback"}
          </Button>
          {isMobile && (
            <Button
              variant="outline"
              size="sm"
              aria-label="Components"
              onClick={() => setMobileComponentsOpen(true)}
            >
              <Box className="size-4" />
              {componentUsages.length > 0 && (
                <Badge variant="secondary" className="ml-1 text-[10px]">
                  {componentUsages.length}
                </Badge>
              )}
            </Button>
          )}
          <Button
            variant="outline"
            size={isMobile ? "icon-sm" : "sm"}
            aria-label={isMobile ? "Share" : undefined}
            onClick={() => void copyShareLink(frameShareUrl(frameId, projectId))}
          >
            <Link2 className="size-4" />
            {!isMobile && "Share"}
          </Button>
          {frameVersions.length > 1 && (
            <Button
              variant="outline"
              size="sm"
              aria-label={isMobile ? `Versions (${frameVersions.length})` : undefined}
              onClick={() => setShowVersionTimeline((v) => !v)}
            >
              <Clock className="size-4" />
              {isMobile ? frameVersions.length : `Versions (${frameVersions.length})`}
            </Button>
          )}
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" onClick={handleZoomOut} aria-label="Zoom out">
              <Minus className="size-4" />
            </Button>
            {!isMobile && (
              <Button
                variant="ghost"
                size="sm"
                className="w-14 px-0 font-mono text-xs tabular-nums"
                onClick={zoomToFit}
                aria-label={`Zoom ${Math.round(zoom * 100)}%, zoom to fit`}
                title="Zoom to fit (Shift+1)"
              >
                {Math.round(zoom * 100)}%
              </Button>
            )}
            <Button variant="outline" size="icon" onClick={handleZoomIn} aria-label="Zoom in">
              <Plus className="size-4" />
            </Button>
          </div>
        </div>
      </header>

      {/* Older-version banner */}
      {isOlderVersion && (
        <div className="bg-muted/50 flex items-center justify-between border-b px-4 py-2 text-sm">
          <span className="text-muted-foreground">You're viewing an older version</span>
          <Button size="sm" variant="secondary" onClick={() => handleVersionSelect(frameVersions[0].id)}>
            View Latest
          </Button>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* Version sidebar */}
        {showVersionTimeline && (
          <aside className="bg-background flex w-80 shrink-0 flex-col border-r">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <h2 className="text-sm font-semibold">Version History</h2>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close version history"
                onClick={() => setShowVersionTimeline(false)}
              >
                <X className="size-4" />
              </Button>
            </div>
            <ScrollArea className="flex-1">
              <div className="space-y-2 p-3">
                {frameVersions.map((version, index) => {
                  const isCurrent = version.id === frameId
                  const isLatest = index === 0
                  const date = version.updated || version.created
                  const uploader = frameUploaderLabel(version)
                  return (
                    <div
                      key={version.id}
                      className={`rounded-lg border p-3 ${isCurrent ? "border-primary bg-primary/5" : "border-border"}`}
                    >
                      <div className="mb-2 flex items-center gap-2">
                        {isLatest && <Badge variant="secondary">Latest</Badge>}
                        {isCurrent && (
                          <span className="text-primary flex items-center gap-1 text-xs font-medium">
                            <Check className="size-3" /> Viewing
                          </span>
                        )}
                      </div>
                      {uploader && (
                        <p className="text-muted-foreground mb-0.5 truncate text-xs">
                          Uploaded by {uploader}
                        </p>
                      )}
                      <p className="text-muted-foreground mb-3 text-xs">{formatDate(date)}</p>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          className="flex-1"
                          disabled={isCurrent}
                          onClick={() => handleVersionSelect(version.id)}
                        >
                          View
                        </Button>
                        {canManage && (
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label="Delete version"
                            onClick={() => setDeleteVersionId(version.id)}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </ScrollArea>
          </aside>
        )}

        {/* Canvas */}
        <div className="relative flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-2 border-b px-3 py-2">
            <div className="relative w-full max-w-xs">
              <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
              <Input
                className="h-8 pl-8 text-xs"
                placeholder="Filter layers…"
                value={layerSearch}
                onChange={(e) => setLayerSearch(e.target.value)}
              />
            </div>
            <span className="text-muted-foreground text-xs">
              {visibleLayers.length} / {allLayers.length} layers
            </span>
          </div>

          <div
            ref={canvasRef}
            className="bg-muted/30 relative flex-1 overflow-hidden"
            style={{ cursor: isDragging ? "grabbing" : "default" }}
            onClick={handleCanvasClick}
            onContextMenu={handleContextMenu}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={endDrag}
            onMouseLeave={endDrag}
          >
            <div className="flex h-full w-full items-center justify-center p-8">
              {/* Outer box is the *visual* size so flex centering works at any zoom.
                  Inner box keeps design-pixel dimensions; scale is applied here. */}
              <div
                className="relative shrink-0"
                style={{
                  width: baseWidth * zoom,
                  height: baseHeight * zoom,
                }}
              >
                <div
                  data-frame-transform
                  className="absolute top-0 left-0 shadow-xl"
                  style={{
                    width: baseWidth,
                    height: baseHeight,
                    transform: `translate(${viewPanX}px, ${viewPanY}px) scale(${zoom})`,
                    transformOrigin: "top left",
                  }}
                  onClick={handleOverlayClick}
                  onDoubleClick={handleOverlayDoubleClick}
                  onMouseOver={handleOverlayHover}
                  onMouseLeave={() => setHoveredLayer(null)}
                >
                  <FrameImage frame={frame} width={baseWidth} height={baseHeight} />

                  {highlightedLayerIds && (
                    <svg
                      className="pointer-events-none absolute inset-0"
                      width={baseWidth}
                      height={baseHeight}
                      aria-hidden
                    >
                      <defs>
                        <mask id={highlightMaskId}>
                          <rect width={baseWidth} height={baseHeight} fill="white" />
                          {allLayers
                            .filter((l) => highlightedLayerIds.has(l.id))
                            .map((l) => (
                              <rect
                                key={l.id}
                                x={l.x || 0}
                                y={l.y || 0}
                                width={l.width || 0}
                                height={l.height || 0}
                                fill="black"
                              />
                            ))}
                        </mask>
                      </defs>
                      <rect
                        width={baseWidth}
                        height={baseHeight}
                        fill="rgba(0,0,0,0.4)"
                        mask={`url(#${highlightMaskId})`}
                      />
                    </svg>
                  )}

                  {/* Layer overlays */}
                  <LayerOverlays
                    layers={visibleLayers}
                    selectedId={selectedLayer?.id ?? null}
                    menuHoveredId={menuHoveredLayerId}
                    highlightedIds={highlightedLayerIds}
                  />

                  {/* Padding overlays for hovered layer */}
                  {hoveredLayer && hoveredPadding && (
                    <PaddingOverlay layer={hoveredLayer} padding={hoveredPadding} />
                  )}

                  {/* Distance measurement */}
                  {distance && (
                    <svg
                      className="pointer-events-none absolute inset-0 overflow-visible"
                      width={baseWidth}
                      height={baseHeight}
                    >
                      <line
                        x1={distance.point1.x}
                        y1={distance.point1.y}
                        x2={distance.point2.x}
                        y2={distance.point2.y}
                        stroke="#ef4444"
                        strokeWidth={1}
                        strokeDasharray="4 3"
                        vectorEffect="non-scaling-stroke"
                      />
                      <g
                        transform={`translate(${(distance.point1.x + distance.point2.x) / 2}, ${
                          (distance.point1.y + distance.point2.y) / 2
                        }) scale(${1 / zoom})`}
                      >
                        <rect x={-16} y={-9} width={32} height={18} rx={4} fill="#ef4444" />
                        <text x={0} y={0} fill="white" fontSize={11} textAnchor="middle" dominantBaseline="central">
                          {distance.distance}px
                        </text>
                      </g>
                    </svg>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right rail — desktop */}
        {!isMobile && (
          <aside className="bg-background flex w-80 shrink-0 flex-col border-l">
            <Tabs
              value={rightRailTab}
              onValueChange={(v) => setRightRailTab(v as RightRailTab)}
              className="flex min-h-0 flex-1 flex-col gap-0"
            >
              <div className="flex items-center gap-1 border-b px-2 py-1.5">
                <TabsList variant="default" className="h-8 flex-1">
                  <TabsTrigger value="inspect" className="text-xs">
                    Inspect
                  </TabsTrigger>
                  <TabsTrigger value="components" className="text-xs">
                    Components
                    {componentUsages.length > 0 && (
                      <span className="text-muted-foreground ml-1 tabular-nums">
                        {componentUsages.length}
                      </span>
                    )}
                  </TabsTrigger>
                </TabsList>
                {selectedLayer && rightRailTab === "inspect" && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8 shrink-0"
                    aria-label="Clear selection"
                    onClick={() => setSelectedLayer(null)}
                  >
                    <X className="size-4" />
                  </Button>
                )}
              </div>
              <TabsContent
                value="inspect"
                className="mt-0 min-h-0 flex-1 overflow-hidden data-[hidden]:hidden"
              >
                <ScrollArea className="h-full">
                  {selectedLayer ? (
                    <Inspector layer={selectedLayer} figmaFileUrl={figmaFileUrl} />
                  ) : (
                    <p className="text-muted-foreground p-4 text-sm">
                      Select a layer on the canvas to inspect layout, styles, and
                      code.
                    </p>
                  )}
                </ScrollArea>
              </TabsContent>
              <TabsContent
                value="components"
                className="mt-0 min-h-0 flex-1 overflow-hidden data-[hidden]:hidden"
              >
                <ScrollArea className="h-full">
                  <FrameComponentsPanel
                    usages={componentUsages}
                    selectedGroupKey={activeGroupKey}
                    onSelect={handleComponentUsageSelect}
                  />
                </ScrollArea>
              </TabsContent>
            </Tabs>
          </aside>
        )}
      </div>

      {/* Inspector — mobile drawer */}
      {isMobile && (
        <Drawer open={!!selectedLayer} onOpenChange={(o) => !o && setSelectedLayer(null)}>
          <DrawerContent className="h-[70vh]">
            <DrawerHeader>
              <DrawerTitle>{selectedLayer?.name}</DrawerTitle>
            </DrawerHeader>
            <div className="min-h-0 flex-1 overflow-auto">
              {selectedLayer && (
                <Inspector layer={selectedLayer} figmaFileUrl={figmaFileUrl} />
              )}
            </div>
          </DrawerContent>
        </Drawer>
      )}

      {/* Components — mobile drawer */}
      {isMobile && (
        <Drawer open={mobileComponentsOpen} onOpenChange={setMobileComponentsOpen}>
          <DrawerContent className="h-[70vh]">
            <DrawerHeader>
              <DrawerTitle>Components in this screen</DrawerTitle>
            </DrawerHeader>
            <div className="min-h-0 flex-1 overflow-auto">
              <FrameComponentsPanel
                usages={componentUsages}
                selectedGroupKey={activeGroupKey}
                onSelect={handleComponentUsageSelect}
              />
            </div>
          </DrawerContent>
        </Drawer>
      )}

      {/* Overlapping-layer picker */}
      {contextMenuOpen && contextMenuPosition && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setContextMenuOpen(false)} />
          <div
            className="bg-popover text-popover-foreground fixed z-50 max-h-64 w-56 overflow-auto rounded-lg border p-1 shadow-lg"
            style={{ left: contextMenuPosition.x, top: contextMenuPosition.y }}
          >
            <div className="text-muted-foreground px-2 py-1.5 text-xs font-medium">Select Layer</div>
            {overlappingLayers.map((layer) => (
              <button
                key={layer.id}
                className="hover:bg-accent flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm"
                onMouseEnter={() => setMenuHoveredLayerId(layer.id)}
                onMouseLeave={() => setMenuHoveredLayerId(null)}
                onClick={() => {
                  setHighlightedGroupKey(null)
                  clearComponentQuery()
                  setRightRailTab("inspect")
                  setSelectedLayer(layer)
                  setContextMenuOpen(false)
                  setMenuHoveredLayerId(null)
                }}
              >
                <span className="truncate">{layer.name}</span>
                <span className="text-muted-foreground ml-2 shrink-0 text-xs">{layer.type}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {/* Delete version confirm */}
      <AlertDialog open={!!deleteVersionId} onOpenChange={(o) => !o && setDeleteVersionId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this version?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes this frame version and all of its layers. This cannot be undone.
              {deleteError && <span className="text-destructive mt-2 block">{deleteError}</span>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); confirmDeleteVersion() }} disabled={deleting}>
              {deleting ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />
    </div>
  )
}

function PaddingOverlay({
  layer,
  padding,
}: {
  layer: Layer
  padding: { top: number; right: number; bottom: number; left: number }
}) {
  const x = layer.x || 0
  const y = layer.y || 0
  const w = layer.width || 0
  const h = layer.height || 0
  const fill = "rgba(239,68,68,0.25)"
  return (
    <div className="pointer-events-none absolute" style={{ left: x, top: y, width: w, height: h }}>
      {padding.top > 0 && (
        <div className="absolute" style={{ left: 0, top: 0, width: "100%", height: padding.top, background: fill }} />
      )}
      {padding.bottom > 0 && (
        <div className="absolute" style={{ left: 0, bottom: 0, width: "100%", height: padding.bottom, background: fill }} />
      )}
      {padding.left > 0 && (
        <div className="absolute" style={{ left: 0, top: 0, width: padding.left, height: "100%", background: fill }} />
      )}
      {padding.right > 0 && (
        <div className="absolute" style={{ right: 0, top: 0, width: padding.right, height: "100%", background: fill }} />
      )}
    </div>
  )
}
