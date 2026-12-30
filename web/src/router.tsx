import { lazy, Suspense } from "react"
import { Navigate, useLocation } from "react-router-dom"

import { PageLoading } from "@/components/page"
import { ProtectedRoute } from "@/protected-route"

const ApplicationsApp = lazy(() => import("@/applications-app"))
const SignInScreen = lazy(() => import("@/sign-in-screen").then((module) => ({ default: module.SignInScreen })))
const SetupScreen = lazy(() => import("@/setup-screen").then((module) => ({ default: module.SetupScreen })))

// Vite drops this import from a build, so the page never ships.
const PartsPage = import.meta.env.DEV ? lazy(() => import("@/parts-page").then((module) => ({ default: module.PartsPage }))) : null

export default function AppRouter() {
  const { pathname, search, hash } = useLocation()

  // Old bookmarks still work. The new addresses are in docs/ui-revamp-plan.md.
  if (pathname === "/status") return <Navigate replace to={{ pathname: "/health", search, hash }} />
  // A GitHub App from an older version sends people back here, with a code.
  if (pathname === "/onboarding") return <Navigate replace to={{ pathname: "/setup", search, hash }} />
  if (pathname === "/docs") return <Navigate replace to="/settings" />
  const oldPath = pathname.match(/^\/applications(\/.*)?$/)
  if (oldPath) return <Navigate replace to={{ pathname: "/projects" + (oldPath[1] || ""), search, hash }} />

  if (PartsPage && pathname === "/dev/parts") return <Suspense fallback={<PageLoading />}><PartsPage /></Suspense>

  if (pathname === "/login") return <Suspense fallback={<PageLoading />}><SignInScreen /></Suspense>
  if (pathname === "/setup") return <ProtectedRoute><Suspense fallback={<PageLoading />}><SetupScreen /></Suspense></ProtectedRoute>

  return <ProtectedRoute><Suspense fallback={<PageLoading />}><ApplicationsApp /></Suspense></ProtectedRoute>
}
