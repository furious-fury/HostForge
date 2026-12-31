import type { DeploymentDTO } from "@/api"

export const docsURL = "https://github.com/furious-fury/HostForge/tree/main/site/src/content/docs"

/** A link inside text or a table. */
export const textLink = "focus-ring rounded-control font-semibold text-foreground hover:underline"

/** One app in one environment. */
export type ServicePlace = { projectID: string; environmentID: string; serviceID: string }

export function servicePath({ projectID, environmentID, serviceID }: ServicePlace) {
  return `/projects/${projectID}/${environmentID}/${serviceID}`
}

/** One environment of a project. */
export function projectPath({ projectID, environmentID }: Omit<ServicePlace, "serviceID">) {
  return `/projects/${projectID}/${environmentID}`
}

const projectPages = { Overview: "", Domains: "/domains", Variables: "/variables", Settings: "/settings" }

export type ProjectTab = keyof typeof projectPages

export const projectTabs = Object.keys(projectPages) as ProjectTab[]

/** Settings is for the whole project. It only remembers the environment for the way back. */
export function projectTabPath(projectID: string, tab: ProjectTab, environmentID?: string) {
  const base = `/projects/${projectID}`
  if (!environmentID) return base + (tab === "Variables" ? "/environment" : projectPages[tab])
  if (tab === "Settings") return `${base}${projectPages[tab]}?environment=${environmentID}`
  return `${base}/${environmentID}${projectPages[tab]}`
}

/** Add a service. It starts with this environment. */
export function newServicePath(projectID: string, environmentID: string) {
  return `/projects/${projectID}/services/new?environment=${environmentID}`
}

/** Old project pages have a name in the place of the environment: `/projects/:project/domains`. */
export const oldProjectPages = ["services", "deployments", "domains", "environment", "activity", "settings"]

export type ServiceTab = "deployments" | "logs" | "metrics" | "variables" | "domains" | "jobs" | "backups" | "settings"

export function serviceTabPath(place: ServicePlace, tab: ServiceTab) {
  return `${servicePath(place)}/${tab}`
}

/** One scheduled job, or the page that adds one. */
export function jobPath(place: ServicePlace, jobID: string) {
  return `${serviceTabPath(place, "jobs")}/${jobID}`
}

export type DatabaseTab = "backups" | "settings"

/** The tabs of a database. Its overview is at `servicePath`. */
export function databaseTabPath(place: ServicePlace, tab: DatabaseTab) {
  return `${servicePath(place)}/${tab}`
}

/** `/deployments/:id` also works. It opens the full address. */
export function deploymentPath({ id, application_id, environment_id, service_id }: Pick<DeploymentDTO, "id" | "application_id" | "environment_id" | "service_id">) {
  if (!application_id) return `/deployments/${id}`
  return `${servicePath({ projectID: application_id, environmentID: environment_id, serviceID: service_id })}/deployments/${id}`
}
