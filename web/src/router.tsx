import { lazy, Suspense } from "react"
import { Navigate, useLocation } from "react-router-dom"

import { ProtectedRoute } from "@/protected-route"

const ApplicationsApp = lazy(() => import("@/applications-app"))
const LoginScreen = lazy(() => import("@/auth-screens").then((module) => ({ default: module.LoginScreen })))
const OnboardingScreen = lazy(() => import("@/auth-screens").then((module) => ({ default: module.OnboardingScreen })))

// Vite drops this import from a build, so the page never ships.
const PartsPage = import.meta.env.DEV ? lazy(() => import("@/parts-page").then((module) => ({ default: module.PartsPage }))) : null

function RouteLoading() {
  return <main className="min-h-svh bg-background p-6 text-foreground" aria-busy="true" aria-label="Loading page"><div className="mx-auto max-w-[1600px] animate-pulse"><div className="mb-8 h-8 w-48 rounded-md bg-muted" /><div className="h-64 rounded-xl border bg-card" /></div></main>
}

export default function AppRouter() {
  const { pathname, search, hash } = useLocation()

  // Projects were called applications before. Old bookmarks still work.
  const oldPath = pathname.match(/^\/applications(\/.*)?$/)
  if (oldPath) return <Navigate replace to={{ pathname: "/projects" + (oldPath[1] || ""), search, hash }} />

  if (PartsPage && pathname === "/dev/parts") return <Suspense fallback={<RouteLoading />}><PartsPage /></Suspense>

  return <div className="hf-old-screens"><OldScreens pathname={pathname} /></div>
}

/** Screens from before docs/design-system.md. Take a route out when its screen is rebuilt. */
function OldScreens({ pathname }: { pathname: string }) {
  if (pathname === "/login") return <Suspense fallback={<RouteLoading />}><LoginScreen /></Suspense>
  if (pathname === "/onboarding") return <ProtectedRoute><Suspense fallback={<RouteLoading />}><OnboardingScreen /></Suspense></ProtectedRoute>

  return <ProtectedRoute><Suspense fallback={<RouteLoading />}><ApplicationsApp /></Suspense></ProtectedRoute>
}
