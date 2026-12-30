import type { DeploymentDTO } from "@/api"

export const docsURL = "https://github.com/furious-fury/HostForge/tree/main/site/src/content/docs"

/** A link inside text or a table. */
export const textLink = "focus-ring rounded-control font-semibold text-foreground hover:underline"

/** One app in one environment. */
export type ServicePlace = { projectID: string; environmentID: string; serviceID: string }

export function servicePath({ projectID, environmentID, serviceID }: ServicePlace) {
  return `/projects/${projectID}/${environmentID}/${serviceID}`
}

/** The tabs with the environment in their address. */
export function serviceTabPath(place: ServicePlace, tab: "deployments" | "logs" | "metrics") {
  return `${servicePath(place)}/${tab}`
}

/** The tabs from before docs/design-system.md. They pick the environment by its name. */
export function oldTabPath(place: { projectID: string; serviceID: string; environment: string }, tab: "environment" | "domains" | "settings") {
  return `/projects/${place.projectID}/services/${place.serviceID}/${tab}?environment=${encodeURIComponent(place.environment)}`
}

/** `/deployments/:id` also works. It opens the full address. */
export function deploymentPath({ id, application_id, environment_id, service_id }: Pick<DeploymentDTO, "id" | "application_id" | "environment_id" | "service_id">) {
  if (!application_id) return `/deployments/${id}`
  return `${servicePath({ projectID: application_id, environmentID: environment_id, serviceID: service_id })}/deployments/${id}`
}
