import { queryOptions, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef } from "react"

import { api, queryKeys } from "@/api"
import { isRunning } from "@/lib/deployments"
import { newestFirst, type ProjectDetail, serviceRows } from "@/lib/services"

/** Projects that are not archived, with their environments and services. */
export function useProjects({ enabled = true, live = false } = {}) {
  const list = useQuery({ queryKey: queryKeys.applications, queryFn: ({ signal }) => api.applications(signal), enabled, refetchInterval: live && 30_000 })
  const details = useQueries({
    queries: (list.data?.applications ?? []).filter((project) => !project.archived).map((project) => ({
      queryKey: queryKeys.application(project.id),
      queryFn: ({ signal }: { signal: AbortSignal }) => api.application(project.id, signal),
      enabled,
      refetchInterval: live && 15_000,
    })),
  })

  return {
    projects: details.flatMap((detail) => detail.data ?? []),
    isPending: list.isPending || details.some((detail) => detail.isPending),
    isError: list.isError || details.some((detail) => detail.isError),
    refetch: () => { void list.refetch(); details.forEach((detail) => void detail.refetch()) },
  }
}

/** The 100 newest deployments, newest first. The menu and Overview share this. */
export function useDeployments() {
  const query = useQuery({
    queryKey: queryKeys.deployments(),
    queryFn: ({ signal }) => api.deployments({}, signal),
    refetchInterval: ({ state }) => state.data?.deployments.some(isRunning) ? 3_000 : 15_000,
  })
  const deployments = newestFirst(query.data?.deployments ?? [])

  return { ...query, deployments, running: deployments.filter(isRunning) }
}

/** Every service of every project, with what it does now. Overview and Projects share this. */
export function useServiceRows() {
  const { projects, ...projectsQuery } = useProjects({ live: true })
  const deploymentsQuery = useDeployments()
  const apps = projects.flatMap(({ services }) => services.filter((service) => service.service_type === "application"))
  const serviceQueries = useQueries({ queries: apps.map(({ id }) => ({ queryKey: queryKeys.service(id), queryFn: ({ signal }: { signal: AbortSignal }) => api.service(id, signal), refetchInterval: 15_000 })) })

  return {
    projects,
    rows: serviceRows(projects, serviceQueries.flatMap(({ data }) => data ?? []), deploymentsQuery.deployments),
    deploymentsQuery,
    isPending: projectsQuery.isPending || deploymentsQuery.isPending || serviceQueries.some((query) => query.isPending),
    isError: projectsQuery.isError || serviceQueries.some((query) => query.isError),
    refetch: () => {
      projectsQuery.refetch()
      serviceQueries.forEach((query) => void query.refetch())
    },
  }
}

/** The public IPv4 address. The server measures its folders for this answer, so ask once. */
export function useServerAddress() {
  const { data, isPending } = useQuery({ queryKey: queryKeys.settings, queryFn: ({ signal }) => api.settings(signal), staleTime: Infinity })
  if (isPending) return undefined
  return data?.dns.server_ipv4 || data?.dns.detected_ipv4 || window.location.hostname
}

/** The menu asks for this on every page, so it also shows whether the server answers. */
export function useSystemStatus() {
  return useQuery({
    queryKey: queryKeys.systemStatus,
    queryFn: ({ signal }) => api.systemStatus(signal),
    refetchInterval: ({ state }) => state.status === "error" ? 5_000 : 30_000,
  })
}

/** The backups of one database, newest first. */
export function backupsQuery(instanceID: string) {
  return queryOptions({
    queryKey: ["database-backups", instanceID],
    queryFn: async ({ signal }) => {
      const { backups } = await api.databaseBackups(instanceID, signal)
      return { backups: [...backups].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)) }
    },
    refetchInterval: ({ state }) => state.data?.backups.some(({ status }) => ["queued", "running", "deleting"].includes(status)) ? 2_000 : 60_000,
  })
}

export type ConnectedDatabase = { id: string; name: string; variable: string; replaces: boolean }

/** The databases that give this app their address. Each database knows its own apps. */
export function useConnectedDatabases(project: ProjectDetail, environmentID: string, serviceID: string) {
  const databases = project.services.filter((service) => service.service_type === "database")
  const queries = useQueries({ queries: databases.map(({ id }) => ({ queryKey: queryKeys.service(id), queryFn: ({ signal }: { signal: AbortSignal }) => api.service(id, signal) })) })
  return {
    connected: queries.flatMap(({ data }, index) => Object.values(data?.database_bindings ?? {}).flat()
      .filter((binding) => binding.consumer_service_id === serviceID && binding.environment_id === environmentID)
      .map((binding): ConnectedDatabase => ({ id: databases[index].id, name: databases[index].name, variable: binding.variable_key, replaces: binding.replace_existing }))),
    isPending: queries.some((query) => query.isPending),
    isError: queries.some((query) => query.isError),
    refetch: () => queries.forEach((query) => void query.refetch()),
  }
}

export function useRefreshServices() {
  const queryClient = useQueryClient()
  return () => Promise.all([queryKeys.applications, queryKeys.databases, queryKeys.allDomains, ["services"], ["deployments"]].map((queryKey) => queryClient.invalidateQueries({ queryKey })))
}

/** When a deploy ends, its service changes too. Pages that show services use this. */
export function useRefreshAfterDeploys() {
  const refresh = useRefreshServices()
  const { running } = useDeployments()
  const runningIDs = running.map(({ id }) => id).join()
  const lastRunningIDs = useRef(runningIDs)
  useEffect(() => {
    if (lastRunningIDs.current && lastRunningIDs.current !== runningIDs) void refresh()
    lastRunningIDs.current = runningIDs
  })
}
