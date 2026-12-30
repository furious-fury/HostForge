import { useEffect, useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Navigate, useLocation } from "react-router-dom"

import { APIError, api, queryKeys, unauthorizedEvent } from "@/api"
import { MessagePage } from "@/components/message-page"
import { PageLoading } from "@/components/page"
import { Button } from "@/components/ui/button"

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const location = useLocation()
  const [sessionExpired, setSessionExpired] = useState(false)
  useEffect(() => {
    const handleUnauthorized = () => setSessionExpired(true)
    window.addEventListener(unauthorizedEvent, handleUnauthorized)
    return () => window.removeEventListener(unauthorizedEvent, handleUnauthorized)
  }, [])
  const session = useQuery({
    queryKey: queryKeys.session,
    queryFn: ({ signal }) => api.session(signal),
    retry: false,
    staleTime: 30_000,
  })

  if (session.isPending) return <PageLoading />

  if (sessionExpired || session.error instanceof APIError && session.error.status === 401) {
    const returnTo = `${location.pathname}${location.search}`
    return <Navigate to={`/login?returnTo=${encodeURIComponent(returnTo)}`} replace />
  }

  if (session.isError) {
    return (
      <MessagePage title="HostForge does not answer" about="What to do" action={<Button busy={session.isFetching} onClick={() => session.refetch()}>Try again</Button>}>
        Your apps can still run without it. Check your connection and that the server is on, then try again.
      </MessagePage>
    )
  }

  return children
}
