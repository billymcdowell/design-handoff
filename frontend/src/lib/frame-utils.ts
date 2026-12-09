import type { Frame, Section, User } from "./types"

/** Display name for a PocketBase user (name, else email). */
export function userDisplayName(user: User | null | undefined): string | null {
  if (!user) return null
  const name = typeof user.name === "string" ? user.name.trim() : ""
  if (name) return name
  if (typeof user.email === "string" && user.email.trim()) return user.email.trim()
  return null
}

/**
 * Who uploaded this frame. Frames are owner-scoped today, so the project
 * owner is the uploader (expanded via `project.owner`).
 */
export function frameUploaderLabel(frame: Frame): string | null {
  return userDisplayName(frame.expand?.project?.expand?.owner)
}

/** Sort versions newest-first by publish time. `updated` also moves on edits
 *  such as a section move, so it can't tell which version is latest. */
export function sortFramesByDateDesc(frames: Frame[]): Frame[] {
  return [...frames].sort(
    (a, b) => new Date(b.created).getTime() - new Date(a.created).getTime()
  )
}

/** Group by name, keeping only the latest row per name — used for the switcher. */
export function dedupeLatestFrames(frames: Frame[]): Frame[] {
  const frameMap = new Map<string, Frame>()
  for (const f of frames) {
    const existing = frameMap.get(f.name)
    if (!existing) {
      frameMap.set(f.name, f)
    } else {
      const existingDate = new Date(existing.created)
      const currentDate = new Date(f.created)
      if (currentDate > existingDate) frameMap.set(f.name, f)
    }
  }
  return sortFramesByDateDesc([...frameMap.values()])
}

export function isViewingOlderVersion(frameId: string, versions: Frame[]): boolean {
  return versions.length > 1 && versions[0]?.id !== frameId
}

/** Latest frames in the order the project page shows them: by section, then ungrouped. */
export function framesInProjectOrder(frames: Frame[], sections: Section[]): Frame[] {
  const sectionIds = new Set(sections.map((s) => s.id))
  return [
    ...sections.flatMap((section) => frames.filter((f) => f.section === section.id)),
    ...frames.filter((f) => !f.section || !sectionIds.has(f.section)),
  ]
}
