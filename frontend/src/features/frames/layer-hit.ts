/** Attribute the frame canvas reads to find which layer an event hit. */
export const LAYER_ID_ATTRIBUTE = "data-layer-id"

/** The layer an event hit, if it hit a layer overlay. */
export function layerIdFromEvent(e: { target: EventTarget | null }): string | null {
  if (!(e.target instanceof Element)) return null
  return e.target.closest(`[${LAYER_ID_ATTRIBUTE}]`)?.getAttribute(LAYER_ID_ATTRIBUTE) ?? null
}
