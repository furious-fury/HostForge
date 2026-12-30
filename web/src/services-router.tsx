import { lazy } from "react"
import { Link, Navigate } from "react-router-dom"

import { Button } from "@/components/ui/button"
import type { ServiceTab } from "@/lib/links"

const AddService = lazy(() => import("@/services-screens").then((module) => ({ default: module.AddService })))
const ServiceOverview = lazy(() => import("@/services-screens").then((module) => ({ default: module.ServiceOverview })))
const ServicesList = lazy(() => import("@/services-screens").then((module) => ({ default: module.ServicesList })))

const oldTabs: Record<string, ServiceTab> = { deployments: "deployments", logs: "logs", metrics: "metrics", environment: "variables", domains: "domains", settings: "settings" }

export function ServicesRouter({ path }: { path: string }) {
  if (/^\/projects\/[^/]+\/services\/new\/?$/.test(path)) {
    return <AddService applicationID={path.split("/")[2]} />
  }

  // The tabs of an app from before the environment was in the address.
  const [, projectID, serviceID, tab] = path.match(/^\/projects\/([^/]+)\/services\/([^/]+)\/([^/]+)\/?$/) ?? []
  const page = tab && oldTabs[tab]
  if (page) return <ServiceOverview applicationID={projectID} service={serviceID} page={page} />

  const deploymentDetail = path.match(/^\/projects\/[^/]+\/services\/([^/]+)\/deployments\/([^/]+)\/?$/)
  if (deploymentDetail) {
    return <Navigate replace to={`/deployments/${deploymentDetail[2]}`} />
  }

  const serviceMatch = path.match(/^\/projects\/[^/]+\/services\/([^/]+)\/?$/)
  if (serviceMatch) {
    return <ServiceOverview applicationID={path.split("/")[2]} service={serviceMatch[1]} />
  }

  if (/^\/projects\/[^/]+\/services\/?$/.test(path)) {
    return <ServicesList applicationID={path.split("/")[2]} />
  }

  return <main className="mx-auto w-full max-w-[1600px] px-4 py-16 sm:px-6 lg:px-8"><section className="rounded-xl border bg-card p-10 text-center"><h1 className="text-lg font-semibold">Service page not found</h1><p className="mt-2 text-xs text-muted-foreground">This service route is not available.</p><Button asChild className="mt-5"><Link to={"/projects/" + path.split("/")[2] + "/services"}>Return to services</Link></Button></section></main>
}
