import { Domains } from "@/domain-list"
import type { ServicePlace } from "@/lib/links"
import { ServicePage } from "@/service-page"

/** docs/ui-revamp-plan.md, screen 18. */
export function ServiceDomainsScreen({ place }: { place: ServicePlace }) {
  return (
    <ServicePage place={place} tab="Domains">
      {({ row, service }) => (
        <Domains
          key={place.environmentID}
          {...place}
          apps={[service]}
          empty={row.state === "not deployed" ? "No address yet. HostForge makes a free one with the first deploy. You can add your own domain now." : "No address yet. Add your own domain."}
        />
      )}
    </ServicePage>
  )
}
