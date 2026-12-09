import { useEffect, useLayoutEffect, useRef } from "react"
import { pb } from "@/lib/pocketbase"

/**
 * Call `refetch` when records matching `filter` change in `collection`, so a
 * page picks up what the plugin publishes without a reload. Bursts of
 * changes (a publish creates many records) are collapsed into one refetch.
 * Pass a null filter to stay unsubscribed.
 */
export function useRealtimeRefetch(
  collection: string,
  filter: string | null,
  refetch: () => void,
  delayMs = 1000,
) {
  const refetchRef = useRef(refetch)
  useLayoutEffect(() => {
    refetchRef.current = refetch
  })

  useEffect(() => {
    if (!filter) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let unsubscribe: (() => Promise<void>) | undefined

    pb.collection(collection)
      .subscribe(
        "*",
        () => {
          clearTimeout(timer)
          timer = setTimeout(() => refetchRef.current(), delayMs)
        },
        { filter },
      )
      .then((unsub) => {
        if (cancelled) void unsub()
        else unsubscribe = unsub
      })
      .catch(() => {
        // Live updates are a convenience; the page works without them.
      })

    return () => {
      cancelled = true
      clearTimeout(timer)
      void unsubscribe?.()
    }
  }, [collection, filter, delayMs])
}
