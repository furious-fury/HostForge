import { RouteTabs } from "@/components/route-tabs"
import { databaseTabPath, servicePath, type ServicePlace } from "@/lib/links"

export type DatabaseTabName = "Overview" | "Backups" | "Settings"

export function DatabaseTabs({ active, place }: { active: DatabaseTabName; place: ServicePlace }) {
  return (
    <RouteTabs
      active={active}
      label="Database navigation"
      className="mb-0"
      tabs={[
        { label: "Overview", href: servicePath(place) },
        { label: "Backups", href: databaseTabPath(place, "backups") },
        { label: "Settings", href: databaseTabPath(place, "settings") },
      ]}
    />
  )
}
