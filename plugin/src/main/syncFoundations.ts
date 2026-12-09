/// <reference types="@figma/plugin-typings" />

// ─── Sync this file's variables and styles into the shared foundations ────

import {
  countCatalogTokens,
  formatHistorySummary,
  getFoundationFileIdentity,
  getFoundationalElements,
  syncFoundationsData,
} from "./foundational"
import { ConflictError, findSharedFoundationRecord, saveSharedFoundationRecord } from "./pbClient"

export interface FoundationsSyncResult {
  fileName: string
  /** "no changes" when nothing was written. */
  changeLabel: string
}

/** Re-reads and merges again when another designer saved at the same time. */
const MAX_ATTEMPTS = 3

export async function syncFoundations(token: string): Promise<FoundationsSyncResult> {
  const exported = await getFoundationalElements()
  const { fileKey, fileName } = getFoundationFileIdentity()

  for (let attempt = 1; ; attempt++) {
    const existing = await findSharedFoundationRecord(token)
    // Tokens are keyed by Figma variable/style id; renames update `name` on
    // the same id (the diff reports a change, not remove + add).
    const { data, historyEntry } = syncFoundationsData(existing?.data ?? null, {
      fileKey,
      fileName,
      variables: exported.variables,
      styles: exported.styles,
    })
    if (!historyEntry) return { fileName, changeLabel: "no changes" }

    const counts = countCatalogTokens(data.catalog)
    try {
      await saveSharedFoundationRecord(token, existing, {
        data,
        variables_count: counts.variables_count,
        styles_count: counts.styles_count,
      })
      return { fileName, changeLabel: formatHistorySummary(historyEntry.summary) }
    } catch (err) {
      if (err instanceof ConflictError && attempt < MAX_ATTEMPTS) continue
      throw err
    }
  }
}
