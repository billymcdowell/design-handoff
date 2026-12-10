import { Suspense } from "react"
import { Link, Outlet } from "react-router"
import { SidebarProvider, SidebarInset, SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import { Button } from "@/components/ui/button"
import { AppSidebar } from "./app-sidebar"
import { ModeToggle } from "./mode-toggle"
import { CommandPalette } from "@/components/command-palette"
import { useProjects, type AsyncState } from "@/hooks/data"
import { useAuth } from "@/providers/auth-provider"
import type { Project } from "@/lib/types"

export type AppLayoutContext = AsyncState<Project[]>

export function AppLayout() {
  const projectsState = useProjects()
  const projects = projectsState.data ?? []
  const { user, role } = useAuth()

  return (
    <SidebarProvider>
      <AppSidebar projects={projects} />
      <SidebarInset className="h-svh overflow-x-auto">
        <header className="flex h-16 shrink-0 items-center gap-2 border-b px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 h-4" />
          <CommandPalette />
          <div className="ml-auto flex items-center gap-3">
            <ModeToggle />
            {user && (
              <div className="min-w-0 text-right text-sm leading-tight">
                <div className="max-w-[12rem] truncate font-medium sm:max-w-[16rem]">
                  {user.email}
                </div>
                <div className="text-muted-foreground capitalize">{role}</div>
              </div>
            )}
            <Button variant="ghost" size="sm" render={<Link to="/logout" />}>
              Logout
            </Button>
          </div>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4">
          <Suspense fallback={<div className="text-muted-foreground p-4">Loading…</div>}>
            <Outlet context={projectsState satisfies AppLayoutContext} />
          </Suspense>
        </div>
      </SidebarInset>
    </SidebarProvider>
  )
}
