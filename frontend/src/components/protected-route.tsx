import { Navigate, Outlet, useLocation } from "react-router"
import { useFileAccessReady } from "@/lib/file-access"
import { pb } from "@/lib/pocketbase"
import { useAuth } from "@/providers/auth-provider"

export function ProtectedRoute() {
  const { isLoading, user } = useAuth()
  const location = useLocation()
  // On servers with private files, wait for the first file token so images
  // don't render with URLs that fail.
  const filesReady = useFileAccessReady(isLoading ? null : (user?.id ?? null))

  if (isLoading || !filesReady) return null
  if (!pb.authStore.isValid) {
    const redirect = `${location.pathname}${location.search}${location.hash}`
    const search = new URLSearchParams({ redirect })
    return <Navigate to={`/login?${search.toString()}`} replace />
  }
  return <Outlet />
}
