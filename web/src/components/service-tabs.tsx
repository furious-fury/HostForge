import { RouteTabs } from "@/components/route-tabs"
import { servicePath, type ServicePlace, serviceTabPath } from "@/lib/links"
import type { ServiceDetail } from "@/lib/services"

const tabs = ["deployments", "logs", "metrics", "variables", "domains", "jobs", "backups", "settings"] as const

type ServiceTabsProps = {
  active: string
  place: ServicePlace
  /** What the server knows about the app. Some apps have no jobs, or no files to back up. */
  detail?: Pick<ServiceDetail, "service" | "has_files_to_back_up">
}

export function ServiceTabs({ active, place, detail }: ServiceTabsProps) {
  const hidden = [detail?.service.runtime === "compose" && "jobs", !detail?.has_files_to_back_up && "backups"]
  const label = (tab: string) => tab[0].toUpperCase() + tab.slice(1)
  return (
    <RouteTabs
      active={active}
      label="Service navigation"
      className="mb-0"
      tabs={[{ label: "Overview", href: servicePath(place) }, ...tabs.filter((tab) => !hidden.includes(tab) || label(tab) === active).map((tab) => ({ label: label(tab), href: serviceTabPath(place, tab) }))]}
    />
  )
}
