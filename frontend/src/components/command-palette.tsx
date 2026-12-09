import { useEffect, useState } from "react"
import { useNavigate } from "react-router"
import { Folder, Frame as FrameIcon, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command"
import { Kbd } from "@/components/ui/kbd"
import { pb } from "@/lib/pocketbase"
import { escapeFilterValue } from "@/lib/pb-filter"

type Result = {
  type: "project" | "frame"
  id: string
  name: string
  projectId?: string
  projectName?: string
}

const FRAME_RESULTS = 10

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent)

export function CommandPalette() {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<Result[]>([])
  const navigate = useNavigate()

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    document.addEventListener("keydown", down)
    return () => document.removeEventListener("keydown", down)
  }, [])

  const searching = !!query && pb.authStore.isValid
  const visibleResults = searching ? results : []

  useEffect(() => {
    if (!searching) return
    let active = true
    const t = setTimeout(async () => {
      try {
        const q = escapeFilterValue(query)
        const [projects, frames] = await Promise.all([
          pb.collection("projects").getList(1, 5, { filter: `name ~ "${q}"` }),
          // Newest first so each screen resolves to its latest version.
          pb.collection("frames").getList(1, FRAME_RESULTS * 3, {
            filter: `name ~ "${q}"`,
            sort: "-created",
            expand: "project",
            fields: "id,name,project,expand.project.name",
          }),
        ])
        const seen = new Set<string>()
        const latestFrames = frames.items.filter((f) => {
          const key = `${f.project}:${f.name}`
          if (seen.has(key)) return false
          seen.add(key)
          return true
        })
        if (!active) return
        setResults([
          ...projects.items.map((p) => ({ type: "project" as const, id: p.id, name: p.name })),
          ...latestFrames.slice(0, FRAME_RESULTS).map((f) => ({
            type: "frame" as const,
            id: f.id,
            name: f.name,
            projectId: f.project,
            projectName: f.expand?.project?.name,
          })),
        ])
      } catch {
        if (active) setResults([])
      }
    }, 200)
    return () => {
      active = false
      clearTimeout(t)
    }
  }, [query, searching])

  const go = (r: Result) => {
    setOpen(false)
    if (r.type === "project") navigate(`/projects/${r.id}`)
    else navigate(`/frame/${r.id}?projectId=${r.projectId}`)
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        <Search />
        <span className="max-sm:sr-only">Search</span>
        <Kbd className="max-sm:hidden">{IS_MAC ? "⌘K" : "Ctrl K"}</Kbd>
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen}>
        <Command shouldFilter={false}>
          <CommandInput
            placeholder="Search projects and frames…"
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            <CommandEmpty>{query ? "No results." : "Type to search…"}</CommandEmpty>
            {visibleResults.some((r) => r.type === "project") && (
              <CommandGroup heading="Projects">
                {visibleResults
                  .filter((r) => r.type === "project")
                  .map((r) => (
                    <CommandItem key={`project-${r.id}`} value={`project-${r.id}`} onSelect={() => go(r)}>
                      <Folder className="size-4" />
                      {r.name}
                    </CommandItem>
                  ))}
              </CommandGroup>
            )}
            {visibleResults.some((r) => r.type === "frame") && (
              <CommandGroup heading="Frames">
                {visibleResults
                  .filter((r) => r.type === "frame")
                  .map((r) => (
                    <CommandItem key={`frame-${r.id}`} value={`frame-${r.id}`} onSelect={() => go(r)}>
                      <FrameIcon className="size-4" />
                      <span className="truncate">{r.name}</span>
                      {r.projectName && (
                        <CommandShortcut className="truncate tracking-normal">
                          {r.projectName}
                        </CommandShortcut>
                      )}
                    </CommandItem>
                  ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  )
}
