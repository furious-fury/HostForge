import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { Link } from "react-router-dom"

import { api, type ListedDomainDTO, queryKeys } from "@/api"
import { AppSelect } from "@/components/app-select"
import { DataTable } from "@/components/data-table"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { WebAddress } from "@/components/web-address"
import { certificate, isReady, routed } from "@/lib/domains"
import { projectPath, serviceTabPath, textLink } from "@/lib/links"

const kinds = [{ value: "all", label: "All addresses" }, { value: "platform", label: "Free" }, { value: "custom", label: "Your own" }]

/** docs/ui-revamp-plan.md, screen 25. */
export function DomainsScreen() {
  const query = useQuery({
    queryKey: queryKeys.allDomains,
    queryFn: ({ signal }) => api.allDomains(signal),
    refetchInterval: ({ state }) => state.data?.domains.every(isReady) ? 30_000 : 5_000,
  })
  const [text, setText] = useState("")
  const [kind, setKind] = useState("all")

  const all = query.data?.domains ?? []
  const words = text.trim().toLowerCase()
  const shown = all
    .filter((domain) => (kind === "all" || (domain.kind ?? "custom") === kind)
      && `${domain.domain_name} ${domain.service_name} ${domain.application_name} ${domain.environment_name}`.toLowerCase().includes(words))
    .sort((a, b) => urgency(a) - urgency(b))
  const failed = all.filter(isBroken).length

  return (
    <Page>
      <PageHeader title="Domains" />
      <Tray title="All domains" aside={all.length > 0 && (shown.length !== all.length ? `${shown.length} of ${all.length}` : failed ? `${failed} of ${all.length} with a problem` : all.length)}>
        {all.length > 0 && (
          <div className="flex gap-2 border-b p-2">
            <Input type="search" aria-label="Search domains" placeholder="Search" value={text} onChange={(event) => setText(event.target.value)} className="min-w-0 md:max-w-96" />
            <AppSelect aria-label="Kind of address" value={kind} onValueChange={setKind} options={kinds} className="w-40 shrink-0" />
          </div>
        )}
        {query.isPending
          ? <LoadingRows label="Loading the domains" />
          : !query.data
            ? <LoadError what="your domains" onRetry={() => void query.refetch()} />
            : shown.length
              ? <DataTable label="Domains" columns={columns} rows={shown} rowKey={({ id }) => id} />
              : all.length
                ? <EmptyState action={<Button variant="outline" onClick={() => { setText(""); setKind("all") }}>Show all domains</Button>}>No domain matches.</EmptyState>
                : <EmptyState action={<Button asChild variant="outline"><Link to="/projects">Open projects</Link></Button>}>No addresses yet. An app gets a free one with its first deploy. You add your own domain on the page of the app.</EmptyState>}
      </Tray>
    </Page>
  )
}

const isBroken = (domain: ListedDomainDTO) => [routed(domain), certificate(domain)].some(({ tone }) => tone === "bad")

/** Broken ones first, then the ones that wait. */
const urgency = (domain: ListedDomainDTO) => isBroken(domain) ? 0 : isReady(domain) ? 2 : 1

const placeOf = ({ application_id, environment_id, service_id }: ListedDomainDTO) => ({ projectID: application_id, environmentID: environment_id, serviceID: service_id })

const columns = [
  { label: "Address", render: (domain: ListedDomainDTO) => (
    <>
      <WebAddress url={domain.url} copy />
      {domain.kind === "platform" && <span className="block text-small font-normal text-muted-foreground">Free address</span>}
      {isBroken(domain) && <span className="block text-small"><Link to={serviceTabPath(placeOf(domain), "domains")} className={textLink}>See how to fix it</Link></span>}
    </>
  ) },
  { label: "App", render: (domain: ListedDomainDTO) => <Link to={serviceTabPath(placeOf(domain), "domains")} className={textLink}>{domain.service_name}</Link> },
  { label: "Project", render: (domain: ListedDomainDTO) => (
    <Link to={projectPath(placeOf(domain))} className="focus-ring inline-block rounded-control hover:text-foreground hover:underline">
      <span className="block max-w-48 truncate" title={domain.application_name}>{domain.application_name}</span>
      <span className="block text-small">{domain.environment_name}</span>
    </Link>
  ) },
  { label: "Routed", render: (domain: ListedDomainDTO) => { const { tone, label } = routed(domain); return <Status tone={tone}>{label}</Status> } },
  { label: "Certificate", render: (domain: ListedDomainDTO) => { const { tone, label } = certificate(domain); return <Status tone={tone}>{label}</Status> } },
]
