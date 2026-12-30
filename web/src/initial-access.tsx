import { useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"

import { initialDatabaseCredentialProgress, type InitialDatabaseCredentialProgress } from "@/initial-database-credential-progress"
import { InitialDatabaseCredentials } from "@/initial-database-credentials"
import { initialAccessKey } from "@/lib/databases"

type RouteState = { initialExternalConnections?: InitialDatabaseCredentialProgress[]; initialExternalConnectionErrors?: Array<{ environment_id: string; environment_name?: string; error: string }> } | null

/** Shows the public address that a new PostgreSQL database gets, one time. */
export function InitialAccess({ serviceID }: { serviceID: string }) {
  const { pathname, search, hash, state } = useLocation()
  const navigate = useNavigate()
  const routed = state as RouteState
  const [entries] = useState(() => {
    const fromForm = initialDatabaseCredentialProgress(routed?.initialExternalConnections)
    if (fromForm.length) return fromForm
    try {
      return initialDatabaseCredentialProgress(JSON.parse(sessionStorage.getItem(initialAccessKey(serviceID)) || "[]"))
    } catch {
      return []
    }
  })
  const [closed, setClosed] = useState(false)
  const errors = routed?.initialExternalConnectionErrors ?? []
  if (closed || (!entries.length && !errors.length)) return null
  const done = () => {
    setClosed(true)
    sessionStorage.removeItem(initialAccessKey(serviceID))
    navigate(pathname + search + hash, { replace: true, state: null })
  }
  return <div className="hf-old-screens"><InitialDatabaseCredentials entries={entries} errors={errors} onDone={done} /></div>
}
