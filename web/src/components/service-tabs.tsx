import { useLocation } from "react-router-dom"

import { RouteTabs } from "@/components/route-tabs"
import { oldTabPath, servicePath } from "@/lib/links"

type ServiceTabsProps = {
  active: string
  serviceID: string
  applicationID: string
  /** The rebuilt tabs have the environment in their address. The old ones do not know it. */
  environment?: { id: string; name: string }
}

export function ServiceTabs({ active, serviceID, applicationID, environment }: ServiceTabsProps) {
  const { search } = useLocation()
  const name = environment?.name ?? new URLSearchParams(search).get("environment") ?? "Production"
  const old = (tab: Parameters<typeof oldTabPath>[1]) => oldTabPath({ projectID: applicationID, serviceID, environment: name }, tab)
  const base = environment
    ? { overview: servicePath({ projectID: applicationID, environmentID: environment.id, serviceID }), search: "" }
    : { overview: `/projects/${applicationID}/services/${serviceID}`, search: `?environment=${encodeURIComponent(name)}` }

  return (
    <RouteTabs
      active={active}
      label="Service navigation"
      className={environment && "mb-0"}
      tabs={[
        { label: "Overview", href: base.overview + base.search },
        { label: "Deployments", href: `${base.overview}/deployments${base.search}` },
        { label: "Logs", href: `${base.overview}/logs${base.search}` },
        { label: "Metrics", href: `${base.overview}/metrics${base.search}` },
        { label: "Variables", href: old("environment") },
        { label: "Domains", href: old("domains") },
        { label: "Settings", href: old("settings") },
      ]}
    />
  )
}
