import { lazy, Suspense } from "react"
import { BrowserRouter, Routes, Route, Navigate } from "react-router"
import { AuthProvider } from "@/providers/auth-provider"
import { ProtectedRoute } from "@/components/protected-route"
import { AppLayout } from "@/components/layout/app-layout"
import LoginPage from "@/pages/login"
import LogoutPage from "@/pages/logout"
import OauthStartPage from "@/pages/oauth-start"
import OauthCallbackPage from "@/pages/oauth-callback"
import ProjectsPage from "@/pages/projects"

// Heavier pages load on first visit so the projects list (and the plugin's
// OAuth relay pages) don't download the frame viewer or foundations code.
const ProjectDetailPage = lazy(() => import("@/pages/project-detail"))
const FoundationsPage = lazy(() => import("@/pages/foundations"))
const ComponentsPage = lazy(() => import("@/pages/components"))
const ComponentDetailPage = lazy(() => import("@/pages/component-detail"))
const FrameViewerRoute = lazy(() => import("@/pages/frame-viewer"))
const SetupPage = lazy(() => import("@/pages/setup"))
const WebhooksPage = lazy(() => import("@/pages/webhooks"))
const WebhookDetailPage = lazy(() => import("@/pages/webhook-detail"))

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Suspense
          fallback={<div className="p-8 text-muted-foreground">Loading…</div>}
        >
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/logout" element={<LogoutPage />} />
            {/* Plugin Microsoft OAuth relay — public, outside ProtectedRoute */}
            <Route path="/oauth/start" element={<OauthStartPage />} />
            <Route path="/oauth/callback" element={<OauthCallbackPage />} />
            <Route element={<ProtectedRoute />}>
              {/* Frame viewer is full-screen — outside the sidebar shell. */}
              <Route path="/frame/:frameId" element={<FrameViewerRoute />} />
              <Route element={<AppLayout />}>
                <Route index element={<Navigate to="/projects" replace />} />
                <Route path="/projects" element={<ProjectsPage />} />
                <Route
                  path="/projects/:projectId"
                  element={<ProjectDetailPage />}
                />
                <Route path="/foundations" element={<FoundationsPage />} />
                <Route path="/components" element={<ComponentsPage />} />
                <Route path="/setup" element={<SetupPage />} />
                <Route
                  path="/components/:componentKey"
                  element={<ComponentDetailPage />}
                />
                <Route path="/webhooks" element={<WebhooksPage />} />
                <Route
                  path="/webhooks/:webhookId"
                  element={<WebhookDetailPage />}
                />
                {/* Legacy per-project URL → shared foundations */}
                <Route
                  path="/projects/:projectId/foundations"
                  element={<Navigate to="/foundations" replace />}
                />
              </Route>
            </Route>
            <Route path="*" element={<Navigate to="/projects" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  )
}
