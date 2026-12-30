import { RouteTabs } from "@/components/route-tabs"
import { servicePath, type ServicePlace, serviceTabPath } from "@/lib/links"

const tabs = ["deployments", "logs", "metrics", "variables", "domains", "settings"] as const

export function ServiceTabs({ active, place }: { active: string; place: ServicePlace }) {
  return (
    <RouteTabs
      active={active}
      label="Service navigation"
      className="mb-0"
      tabs={[{ label: "Overview", href: servicePath(place) }, ...tabs.map((tab) => ({ label: tab[0].toUpperCase() + tab.slice(1), href: serviceTabPath(place, tab) }))]}
    />
  )
}
