// ─── UI side of the main-thread bridge ──────────────────────────────────────

import { useEffect, useRef } from "react"
import type { MainToUi, UiToMain } from "../messages"

export function post(message: UiToMain) {
  parent.postMessage({ pluginMessage: message }, "*")
}

/** Calls `handler` for every message from the main thread (latest handler wins). */
export function useMainMessages(handler: (message: MainToUi) => void) {
  const ref = useRef(handler)
  useEffect(() => {
    ref.current = handler
  })
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const message = event.data?.pluginMessage as MainToUi | undefined
      if (message) ref.current(message)
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [])
}

/** 32 random bytes as hex: the secret that lets only this plugin claim a sign-in. */
export function randomSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}
