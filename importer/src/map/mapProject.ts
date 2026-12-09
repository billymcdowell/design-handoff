import type { MappedFrame, MappedProject, MappedScreen } from "../model.js"
import type { ZProjectExport, ZScreenVersion } from "../zeplin/types.js"
import { mapLayer } from "./mapLayer.js"

function figmaUrl(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    const u = new URL(url)
    if (u.protocol === "https:" && (u.hostname === "figma.com" || u.hostname.endsWith(".figma.com"))) {
      return url
    }
  } catch {
    /* not a URL */
  }
  return undefined
}

export function mapScreenVersion(version: ZScreenVersion, screenName: string): MappedFrame {
  const ctx = { figma: version.source === "figma" }
  const frame: MappedFrame = {
    name: screenName,
    width: version.width,
    height: version.height,
    imageUrl: version.image_url,
    contentHash: `zeplin:${version.id}`,
    layers: (Array.isArray(version.layers) ? version.layers : []).map((l, i) =>
      mapLayer(l, i, { x: 0, y: 0 }, ctx),
    ),
  }
  const link = figmaUrl(version.source_file_url)
  if (link) frame.figmaUrl = link
  if (typeof version.created === "number") frame.createdAt = version.created
  return frame
}

export function mapProject(exp: ZProjectExport): MappedProject {
  const sectionNames = new Map<string, string>()
  for (const s of exp.sections ?? []) sectionNames.set(s.id, s.name)

  const screens: MappedScreen[] = (exp.screens ?? []).map(({ screen, versions }, index) => {
    const sorted = (versions ?? [])
      .map((v, i) => ({ v, i }))
      .sort((a, b) => (a.v.created ?? 0) - (b.v.created ?? 0) || a.i - b.i)
      .map(({ v }) => mapScreenVersion(v, screen.name))
    const out: MappedScreen = {
      zeplinScreenId: screen.id,
      name: screen.name,
      sortOrder: index,
      versions: sorted,
    }
    const sectionName = screen.section ? sectionNames.get(screen.section.id) : undefined
    if (sectionName !== undefined) out.sectionName = sectionName
    return out
  })

  const used = new Set(screens.map((s) => s.sectionName).filter((n): n is string => n !== undefined))
  const sections: string[] = []
  for (const s of exp.sections ?? []) {
    if (used.has(s.name) && !sections.includes(s.name)) sections.push(s.name)
  }

  return {
    zeplinProjectId: exp.project.id,
    name: exp.project.name,
    sections,
    screens,
  }
}
