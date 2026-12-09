/// <reference types="@figma/plugin-typings" />

// ─── Cached style and variable lookups ──────────────────────────────────────
// Specs and token lists look up the same few styles and variables for
// thousands of nodes. Each publish or sync clears the cache first, so edits
// made between runs are picked up.

const styles = new Map<string, Promise<BaseStyle | null>>()
const variables = new Map<string, Promise<Variable | null>>()
const collections = new Map<string, Promise<VariableCollection | null>>()

export function clearLookupCaches(): void {
  styles.clear()
  variables.clear()
  collections.clear()
}

export function getStyle(id: string): Promise<BaseStyle | null> {
  let found = styles.get(id)
  if (!found) {
    found = figma.getStyleByIdAsync(id).catch(() => null)
    styles.set(id, found)
  }
  return found
}

export function getVariable(id: string): Promise<Variable | null> {
  let found = variables.get(id)
  if (!found) {
    found = figma.variables.getVariableByIdAsync(id).catch(() => null)
    variables.set(id, found)
  }
  return found
}

export function getVariableCollection(id: string): Promise<VariableCollection | null> {
  let found = collections.get(id)
  if (!found) {
    found = figma.variables.getVariableCollectionByIdAsync(id).catch(() => null)
    collections.set(id, found)
  }
  return found
}
