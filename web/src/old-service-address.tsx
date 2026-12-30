import { useQuery } from "@tanstack/react-query"
import { Navigate, useLocation } from "react-router-dom"

import { api, queryKeys, type ServiceEnvironmentDTO } from "@/api"
import { databaseTabPath, servicePath, type ServiceTab, serviceTabPath } from "@/lib/links"
import { ServiceNotLoaded } from "@/service-page"

const tabs: Record<string, ServiceTab> = { deployments: "deployments", logs: "logs", metrics: "metrics", environment: "variables", domains: "domains", settings: "settings" }

/** Addresses from before the environment was in them. They open the environment you mean. */
export function OldServiceAddress({ projectID, serviceID, tab = "" }: { projectID: string; serviceID: string; tab?: string }) {
  const { search, hash, state } = useLocation()
  const projectQuery = useQuery({ queryKey: queryKeys.application(projectID), queryFn: ({ signal }) => api.application(projectID, signal) })
  const serviceQuery = useQuery({ queryKey: queryKeys.service(serviceID), queryFn: ({ signal }) => api.service(serviceID, signal) })
  if (!projectQuery.data || !serviceQuery.data) return <ServiceNotLoaded name={serviceQuery.data?.service.name} title="Overview" queries={[projectQuery, serviceQuery]} />

  const { environments } = projectQuery.data
  const { service, bindings, database_instances: instances } = serviceQuery.data
  const wanted = new URLSearchParams(search).get("environment")?.toLowerCase()
  const bound = (test: (binding: ServiceEnvironmentDTO) => unknown) => environments.find(({ id }) => bindings.some((binding) => binding.environment_id === id && test(binding)))
  const environment = environments.find(({ name }) => name.toLowerCase() === wanted)
    ?? environments.find(({ id }) => instances?.some((instance) => instance.environment_id === id && instance.status !== "deleted"))
    ?? bound((binding) => binding.active_deployment_id)
    ?? bound((binding) => binding.branch)
    ?? environments[0]
  if (!environment) return <Navigate replace to={`/projects/${projectID}`} />

  const place = { projectID, environmentID: environment.id, serviceID }
  if (service.service_type === "database") {
    // Its tabs were in the hash.
    const page = tab === "settings" ? databaseTabPath(place, "settings") : hash === "#backups" ? databaseTabPath(place, "backups") : servicePath(place) + (hash === "#logs" ? "#log" : "")
    return <Navigate replace to={page} state={state} />
  }
  return <Navigate replace to={(tabs[tab] ? serviceTabPath(place, tabs[tab]) : servicePath(place)) + hash} />
}
