/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional server suggested on first run. */
  readonly VITE_API_URL?: string
  /** Optional web app origin for the preset server, if not the same host. */
  readonly VITE_APP_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
