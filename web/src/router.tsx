import { lazy, Suspense } from "react"
import { Navigate, useLocation } from "react-router-dom"

import { ProtectedRoute } from "@/protected-route"

const ApplicationsApp = lazy(() => import("@/applications-app"))
const SignInScreen = lazy(() => import("@/sign-in-screen").then((module) => ({ default: module.SignInScreen })))
const SetupScreen = lazy(() => import("@/setup-screen").then((module) => ({ default: module.SetupScreen })))

// Vite drops this import from a build, so the page never ships.
const PartsPage = import.meta.env.DEV ? lazy(() => import("@/parts-page").then((module) => ({ default: module.PartsPage }))) : null

function RouteLoading() {
  return <main className="min-h-svh bg-background p-6 text-foreground" aria-busy="true" aria-label="Loading page"><div className="mx-auto max-w-[1600px] animate-pulse"><div className="mb-8 h-8 w-48 rounded-md bg-muted" /><div className="h-64 rounded-xl border bg-card" /></div></main>
}

export default function AppRouter() {
  const { pathname, search, hash } = useLocation()

  // Old bookmarks still work. The new addresses are in docs/ui-revamp-plan.md.
  if (pathname === "/status") return <Navigate replace to={{ pathname: "/health", search, hash }} />
  // A GitHub App from an older version sends people back here, with a code.
  if (pathname === "/onboarding") return <Navigate replace to={{ pathname: "/setup", search, hash }} />
  if (pathname === "/docs") return <Navigate replace to="/settings" />
  const oldPath = pathname.match(/^\/applications(\/.*)?$/)
  if (oldPath) return <Navigate replace to={{ pathname: "/projects" + (oldPath[1] || ""), search, hash }} />

  if (PartsPage && pathname === "/dev/parts") return <Suspense fallback={<RouteLoading />}><PartsPage /></Suspense>

  if (pathname === "/login") return <Suspense fallback={<RouteLoading />}><SignInScreen /></Suspense>
  if (pathname === "/setup") return <ProtectedRoute><Suspense fallback={<RouteLoading />}><SetupScreen /></Suspense></ProtectedRoute>

  return <ProtectedRoute><Suspense fallback={<RouteLoading />}><ApplicationsApp /></Suspense></ProtectedRoute>
}
