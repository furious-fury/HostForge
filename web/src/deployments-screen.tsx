import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { Link } from "react-router-dom"

import { api, type DeploymentDTO, type DeploymentFilter, queryKeys } from "@/api"
import { DataTable } from "@/components/data-table"
import { Field } from "@/components/field"
import { FunnelSimpleIcon, TextAlignLeftIcon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { When } from "@/components/when"
import { Change, DeploymentStatus, ReleaseAction, RunningDeployment } from "@/deployment-parts"
import { dayEdge, FilterInput, FilterSelect, type HistoryFilters, HistoryPager, named, Picker, useHistoryFilters } from "@/history-filters"
import { deploymentTime, isRunning, startedBy } from "@/lib/deployments"
import { deploymentPath, type ServicePlace, textLink } from "@/lib/links"
import { useDeployments, useRefreshAfterDeploys } from "@/project-queries"
import { ServicePage } from "@/service-page"

/** docs/ui-revamp-plan.md, screen 26. */
export function AllDeploymentsScreen() {
  useRefreshAfterDeploys()
  return (
    <Page>
      <PageHeader title="Deployments" />
      <DeploymentHistory />
    </Page>
  )
}

/** docs/ui-revamp-plan.md, screen 13. */
export function ServiceDeploymentsScreen({ place }: { place: ServicePlace }) {
  return <ServicePage place={place} tab="Deployments">{() => <DeploymentHistory key={place.environmentID} place={place} />}</ServicePage>
}

const pageSize = 30
// The words in the page address. The server has its own.
const results: Record<string, string> = { live: "SUCCESS", failed: "FAILED", cancelled: "CANCELLED", running: "BUILDING", waiting: "QUEUED" }
const resultOptions = [
  { value: "live", label: "Went live" },
  { value: "failed", label: "Failed" },
  { value: "cancelled", label: "Cancelled" },
  { value: "running", label: "Deploying" },
  { value: "waiting", label: "Waiting" },
]
const starters = ["manual", "webhook", "redeploy", "rollback"]
const starterOptions = [
  { value: "webhook", label: "Push" },
  { value: "manual", label: "You" },
  { value: "redeploy", label: "Redeploy" },
  { value: "rollback", label: "Rollback" },
]

const moreFilters = ["service", "environment", "branch", "from", "to"]
const allFilters = ["result", "by", "project", ...moreFilters]

function DeploymentHistory({ place }: { place?: ServicePlace }) {
  const filters = useHistoryFilters(place ? ["result", "by"] : allFilters)
  const { get, used, after, clear, goTo } = filters
  const by = get("by") ?? ""

  const filter: DeploymentFilter = {
    ...(place
      ? { serviceID: place.serviceID, environmentID: place.environmentID }
      : {
          applicationID: get("project"),
          serviceID: get("service"),
          environmentID: get("environment"),
          branch: get("branch"),
          dateFrom: dayEdge(get("from"), "00:00:00"),
          dateTo: dayEdge(get("to"), "23:59:59"),
        }),
    status: results[get("result") ?? ""],
    trigger: starters.includes(by) ? by : undefined,
    cursor: after,
    limit: pageSize,
  }
  const query = useQuery({
    queryKey: queryKeys.deploymentList(filter),
    queryFn: ({ signal }) => api.deployments(filter, signal),
    placeholderData: keepPreviousData,
    refetchInterval: ({ state }) => state.data?.deployments.some(isRunning) ? 3_000 : 15_000,
  })

  // Without filters, the deploys that run now are above the list and not in it.
  const plain = !used.length && !after
  const { running } = useDeployments()
  const runningHere = plain ? running.filter((item) => !place || (item.service_id === place.serviceID && item.environment_id === place.environmentID)) : []
  const rows = (query.data?.deployments ?? []).filter(({ id }) => !runningHere.some((item) => item.id === id))

  return (
    <>
      {runningHere.map((deployment) => <RunningDeployment key={deployment.id} deployment={deployment} />)}
      <Tray title="History" aside={used.length > 0 && <button type="button" onClick={clear} className={`${textLink} min-h-8`}>Clear filters</button>}>
        <Filters filters={filters} all={!place} />
        <div aria-busy={query.isPlaceholderData || undefined} className="aria-busy:opacity-60">
          {query.isPending
            ? <LoadingRows label="Loading deployments" rows={8} />
            : query.isError && !query.data
              ? <LoadError what="the deployments" onRetry={() => after ? goTo() : void query.refetch()} />
              : rows.length
                ? <DataTable label="Deployments" columns={place ? serviceColumns : allColumns} rows={rows} rowKey={({ id }) => id} />
                : used.length
                  ? <EmptyState action={<Button variant="outline" onClick={clear}>Clear filters</Button>}>No deployment matches these filters.</EmptyState>
                  : <EmptyState>{runningHere.length ? "Nothing before this deploy." : "No deployments yet. Every deploy shows here, with its log."}</EmptyState>}
        </div>
        <HistoryPager filters={filters} next={query.data?.next_cursor} busy={query.isPlaceholderData} />
      </Tray>
    </>
  )
}

function Filters({ filters, all }: { filters: HistoryFilters; all: boolean }) {
  const usedMore = moreFilters.filter((name) => filters.get(name)).length
  const [open, setOpen] = useState(usedMore > 0)
  const projectID = filters.get("project") ?? ""
  const projects = useQuery({ queryKey: queryKeys.applications, queryFn: ({ signal }) => api.applications(signal), enabled: all })
  const project = useQuery({ queryKey: queryKeys.application(projectID), queryFn: ({ signal }) => api.application(projectID, signal), enabled: all && Boolean(projectID) })

  return (
    <div className="border-b p-2">
      <div className="grid grid-cols-2 gap-2 md:flex md:*:w-52">
        {all && <FilterSelect label="Project" name="project" first="Every project" options={named(projects.data?.applications)} filters={filters} reset={{ service: "", environment: "" }} />}
        <FilterSelect label="Result" name="result" first="Any result" options={resultOptions} filters={filters} />
        <FilterSelect label="Started by" name="by" first="Started by any" options={starterOptions} filters={filters} />
        {all && <Button variant="quiet" aria-expanded={open} onClick={() => setOpen(!open)} className="md:w-auto!"><FunnelSimpleIcon />{usedMore ? `More filters (${usedMore})` : "More filters"}</Button>}
      </div>
      {all && open && (
        <div className="grid grid-cols-2 gap-3 px-1.5 pt-3.5 pb-1.5 lg:grid-cols-5">
          <Picker label="Service" hint={!projectID && "Pick a project first"}><FilterSelect label="Service" name="service" first="Every service" options={named(project.data?.services.filter(({ service_type }) => service_type === "application"))} filters={filters} /></Picker>
          <Picker label="Environment" hint={!projectID && "Pick a project first"}><FilterSelect label="Environment" name="environment" first="Every environment" options={named(project.data?.environments)} filters={filters} /></Picker>
          <Field label="Branch" hint="The full name">{(control) => <FilterInput name="branch" type="text" control={control} filters={filters} />}</Field>
          <Field label="From">{(control) => <FilterInput name="from" type="date" control={control} filters={filters} />}</Field>
          <Field label="To">{(control) => <FilterInput name="to" type="date" control={control} filters={filters} />}</Field>
        </div>
      )}
    </div>
  )
}

const change = { label: "Change", render: (item: DeploymentDTO) => <Change deployment={item} /> }
const facts = [
  { label: "Result", render: (item: DeploymentDTO) => <DeploymentStatus deployment={item} /> },
  { label: "Started by", render: (item: DeploymentDTO) => startedBy(item) },
  { label: "When", render: (item: DeploymentDTO) => <When at={item.created_at} />, mono: true },
  { label: "Took", render: (item: DeploymentDTO) => <span className="whitespace-nowrap">{deploymentTime(item)}</span>, mono: true, hideOnPhone: true },
]

const serviceColumns = [
  change,
  ...facts,
  { label: "Actions", render: (item: DeploymentDTO) => <span className="flex max-md:-mr-4 md:-mx-3 md:-my-1.5"><ReleaseAction deployment={item} /></span> },
]

const allColumns = [
  change,
  { label: "Service", render: (item: DeploymentDTO) => <span className="block md:min-w-28">{item.application_name} / {item.service_name}<span className="block text-small">{item.environment_name}</span></span> },
  ...facts,
  { label: "Log", render: (item: DeploymentDTO) => <Button asChild variant="ghost" size="icon" className="md:-mx-3 md:-my-1.5"><Link to={`${deploymentPath(item)}#log`} title="Log" aria-label={`Log of ${item.commit_message || item.id.slice(0, 8)}`}><TextAlignLeftIcon /></Link></Button>, hideOnPhone: true },
]
