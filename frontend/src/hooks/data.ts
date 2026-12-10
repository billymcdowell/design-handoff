import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import {
  getUserProjects,
  getUserProjectById,
  getProjectFrames,
  getProjectCoverFrame,
  getProjectSections,
  getFrame,
  getLayersByFrame,
  getFramesByName,
  getLayerPaddingMap,
  getLayerDetails,
  getSharedFoundations,
  getSharedComponentLibrary,
  listLibraryComponents,
  listLibraryComponentsByKeys,
  getLibraryComponentByKey,
  listLibraryComponentVariants,
  getLibraryComponentVariantSpecs,
  findComponentUsages,
  getServerSetup,
} from "@/lib/api"
import { sortFramesByDateDesc, dedupeLatestFrames } from "@/lib/frame-utils"
import type {
  ComponentLibrary,
  Foundation,
  Frame,
  Layer,
  LayerDetail,
  LibraryComponent,
  LibraryComponentVariantRecord,
  Project,
  Section,
} from "@/lib/types"

export interface AsyncState<T> {
  data: T | undefined
  isLoading: boolean
  error: unknown
  refetch: () => void
}

interface Settled<T> {
  /** The request this result belongs to (`key#nonce`). */
  request: string | null
  data: T | undefined
  error: unknown
}

function isAbortError(err: unknown): boolean {
  return !!(err && typeof err === "object" && "isAbort" in err && err.isAbort)
}

/**
 * Minimal data-fetching hook over the PocketBase SDK (no react-query).
 * Re-runs whenever `key` changes or `refetch` is called and ignores stale
 * resolutions. The previous data stays in place while the next request is in
 * flight, so a refetch doesn't flash an empty state.
 */
export function useAsync<T>(fn: () => Promise<T>, key: string, enabled = true): AsyncState<T> {
  const [nonce, setNonce] = useState(0)
  const [settled, setSettled] = useState<Settled<T>>({
    request: null,
    data: undefined,
    error: undefined,
  })
  const fnRef = useRef(fn)
  useLayoutEffect(() => {
    fnRef.current = fn
  })

  const request = `${key}#${nonce}`
  const refetch = useCallback(() => setNonce((n) => n + 1), [])

  useEffect(() => {
    if (!enabled) return
    let active = true
    const run = (retryOnAbort: boolean) => {
      fnRef.current().then(
        (data) => {
          if (active) setSettled({ request, data, error: undefined })
        },
        (err: unknown) => {
          if (!active) return
          // PocketBase auto-cancels duplicate in-flight requests. A supersede
          // from this hook already set active=false; a cancel caused by another
          // hook asking for the same URL gets one retry.
          if (isAbortError(err) && retryOnAbort) {
            run(false)
            return
          }
          setSettled((prev) => ({
            request,
            data: prev.data,
            error: isAbortError(err) ? undefined : err,
          }))
        },
      )
    }
    run(true)
    return () => {
      active = false
    }
  }, [request, enabled])

  const current = settled.request === request
  return {
    data: settled.data,
    isLoading: enabled && !current,
    error: current ? settled.error : undefined,
    refetch,
  }
}

export function useProjects() {
  return useAsync<Project[]>(getUserProjects, "projects")
}

export function useProject(projectId?: string) {
  return useAsync<Project>(() => getUserProjectById(projectId!), `project:${projectId}`, !!projectId)
}

export function useProjectFrames(projectId?: string) {
  return useAsync<Frame[]>(() => getProjectFrames(projectId!), `frames:${projectId}`, !!projectId)
}

export function useProjectCover(projectId: string, enabled = true) {
  return useAsync<Frame | null>(
    () => getProjectCoverFrame(projectId),
    `project-cover:${projectId}`,
    enabled
  )
}

export function useFrame(frameId?: string) {
  return useAsync<Frame | null>(() => getFrame(frameId!), `frame:${frameId}`, !!frameId)
}

export function useLayers(frameId?: string) {
  return useAsync<Layer[]>(() => getLayersByFrame(frameId!), `layers:${frameId}`, !!frameId)
}

export function useFrameVersions(projectId?: string, frameName?: string) {
  return useAsync<Frame[]>(
    async () => sortFramesByDateDesc(await getFramesByName(projectId!, frameName!)),
    `frame-versions:${projectId}:${frameName}`,
    !!projectId && !!frameName
  )
}

export function useLatestFramesByProject(projectId?: string) {
  return useAsync<Frame[]>(
    async () => dedupeLatestFrames(await getProjectFrames(projectId!)),
    `frames-latest:${projectId}`,
    !!projectId
  )
}

export function useProjectSections(projectId?: string) {
  return useAsync<Section[]>(
    () => getProjectSections(projectId!),
    `sections:${projectId}`,
    !!projectId,
  )
}

export function useLayerPaddingMap(frameId?: string) {
  return useAsync(
    () => getLayerPaddingMap(frameId!),
    `layer-padding:${frameId}`,
    !!frameId
  )
}

export function useLayerDetails(layerId?: string) {
  return useAsync<LayerDetail | null>(
    () => getLayerDetails(layerId!),
    `layer-details:${layerId}`,
    !!layerId,
  )
}

export function useSharedFoundations(enabled = true) {
  return useAsync<Foundation | null>(
    () => getSharedFoundations(),
    "foundations",
    enabled,
  )
}

export function useSharedComponentLibrary(enabled = true) {
  return useAsync<ComponentLibrary | null>(
    () => getSharedComponentLibrary(),
    "component-libraries",
    enabled,
  )
}

export function useLibraryComponents(enabled = true) {
  return useAsync<LibraryComponent[]>(
    () => listLibraryComponents(),
    "library-components",
    enabled,
  )
}

/** The library components with these keys, for a frame's Components tab. */
export function useLibraryComponentsByKeys(keys: string[]) {
  return useAsync<LibraryComponent[]>(
    () => listLibraryComponentsByKeys(keys),
    `library-components-by-key:${keys.join(",")}`,
    keys.length > 0,
  )
}

export function useLibraryComponent(key: string | undefined) {
  return useAsync<LibraryComponent | null>(
    () => getLibraryComponentByKey(key!),
    `library-component:${key}`,
    !!key,
  )
}

export function useLibraryComponentVariants(componentId: string | undefined) {
  return useAsync<LibraryComponentVariantRecord[]>(
    () => listLibraryComponentVariants(componentId!),
    `library-component-variants:${componentId}`,
    !!componentId,
  )
}

export function useLibraryComponentVariantSpecs(variantId: string | undefined) {
  return useAsync(
    () => getLibraryComponentVariantSpecs(variantId!),
    `library-component-variant-specs:${variantId}`,
    !!variantId,
  )
}

export function useServerSetup(enabled = true) {
  return useAsync(() => getServerSetup(), "server-setup", enabled)
}

export function useComponentUsages(key: string | undefined) {
  return useAsync(
    () => findComponentUsages(key!),
    `component-usages:${key}`,
    !!key,
  )
}
