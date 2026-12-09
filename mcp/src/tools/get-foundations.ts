import { getPb } from "../pb.js"

/** Loose shape of the shared `foundations` row (see backend/SCHEMA.md). */
type SemanticValue = { kind: string; [key: string]: unknown }

interface Token {
  id: string
  name: string
  category: string
  numberKind?: string
  collectionName?: string
  sourceFileName?: string
  description?: string
  codeSyntax?: Record<string, string>
  modes?: { modeId: string; name: string }[]
  valuesByMode?: Record<string, SemanticValue>
  value?: SemanticValue
  resolvedByMode?: Record<string, { value: SemanticValue; unresolved?: boolean }>
  resolved?: { value: SemanticValue; unresolved?: boolean }
}

interface FoundationsRecord {
  data?: {
    catalog?: Record<string, Token>
    sources?: Record<string, { tokens?: Record<string, Token> }>
  }
}

/** Same naming as the web app's CSS export: background/neutral → --background-neutral. */
function cssVarName(token: Token): string {
  const web = token.codeSyntax?.WEB?.trim()
  const match = web?.match(/--([a-zA-Z0-9_-]+)/)
  if (match) return `--${match[1]}`
  const slug = token.name
    .split(/[/\s]+/)
    .filter(Boolean)
    .join("-")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
  return `--${slug || "token"}`
}

/** A CSS-ready string where one exists, otherwise the raw semantic value. */
function displayValue(value: SemanticValue | undefined): unknown {
  if (!value) return null
  switch (value.kind) {
    case "color":
    case "paint":
      return value.css ?? value.hex ?? value
    case "number":
      return value.value
    case "string":
    case "boolean":
      return value.value
    case "alias":
      return { alias: value.aliasName }
    default:
      return value
  }
}

function valueFor(token: Token, modeId: string | null): unknown {
  const resolved = modeId ? token.resolvedByMode?.[modeId] : token.resolved
  if (resolved && !resolved.unresolved) return displayValue(resolved.value)
  const raw = modeId ? token.valuesByMode?.[modeId] : token.value
  return displayValue(raw)
}

export async function getFoundations(args: { query?: string; category?: string }) {
  const pb = getPb()
  let record: FoundationsRecord
  try {
    record = await pb
      .collection("foundations")
      .getFirstListItem<FoundationsRecord & { id: string }>('slug = "default"')
  } catch {
    return { token_count: 0, tokens: [], note: "No foundations have been synced yet." }
  }

  const catalog =
    record.data?.catalog && Object.keys(record.data.catalog).length > 0
      ? Object.values(record.data.catalog)
      : Object.values(record.data?.sources ?? {}).flatMap((s) => Object.values(s.tokens ?? {}))

  const query = args.query?.trim().toLowerCase()
  const tokens = catalog
    .filter((t) => !args.category || t.category === args.category)
    .filter((t) => !query || t.name.toLowerCase().includes(query))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => ({
      name: t.name,
      category: t.category,
      ...(t.numberKind ? { number_kind: t.numberKind } : {}),
      css_var: cssVarName(t),
      collection: t.collectionName ?? null,
      source: t.sourceFileName ?? null,
      ...(t.description ? { description: t.description } : {}),
      values:
        t.modes && t.modes.length > 0
          ? Object.fromEntries(t.modes.map((m) => [m.name, valueFor(t, m.modeId)]))
          : { default: valueFor(t, null) },
    }))

  return { token_count: tokens.length, tokens }
}
