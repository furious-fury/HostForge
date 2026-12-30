import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { type ReactNode, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"

import { api, type DeploymentDTO, type DeploymentFilter, queryKeys } from "@/api"
import { AppSelect } from "@/components/app-select"
import { DataTable } from "@/components/data-table"
import { Field } from "@/components/field"
import { FunnelSimpleIcon, TextAlignLeftIcon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { When } from "@/components/when"
import { Change, DeploymentStatus, ReleaseAction, RunningDeployment } from "@/deployment-parts"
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
const any = "any"

// The words in the page address. The server has its own.
const results: Record<string, string> = { live: "SUCCESS", failed: "FAILED", cancelled: "CANCELLED", running: "BUILDING", waiting: "QUEUED" }
const resultOptions = [
  { value: any, label: "Any result" },
  { value: "live", label: "Went live" },
  { value: "failed", label: "Failed" },
  { value: "cancelled", label: "Cancelled" },
  { value: "running", label: "Deploying" },
  { value: "waiting", label: "Waiting" },
]
const starters = ["manual", "webhook", "redeploy", "rollback"]
const starterOptions = [
  { value: any, label: "Started by any" },
  { value: "webhook", label: "Push" },
  { value: "manual", label: "You" },
  { value: "redeploy", label: "Redeploy" },
  { value: "rollback", label: "Rollback" },
]

const moreFilters = ["service", "environment", "branch", "from", "to"]
const allFilters = ["result", "by", "project", ...moreFilters]

/** The start or end of a day where you are, for the server. */
function dayEdge(value: string | null, time: string) {
  const date = new Date(`${value}T${time}`)
  return value && !Number.isNaN(date.getTime()) ? date.toISOString() : undefined
}

/** Every filter is in the page address, so a list can be shared and Back works. */
function DeploymentHistory({ place }: { place?: ServicePlace }) {
  const [params, setParams] = useSearchParams()
  const used = (place ? ["result", "by"] : allFilters).filter((name) => params.get(name))
  const after = params.get("after") ?? undefined
  const by = params.get("by") ?? ""

  const filter: DeploymentFilter = {
    ...(place
      ? { serviceID: place.serviceID, environmentID: place.environmentID }
      : {
          applicationID: params.get("project") ?? undefined,
          serviceID: params.get("service") ?? undefined,
          environmentID: params.get("environment") ?? undefined,
          branch: params.get("branch") ?? undefined,
          dateFrom: dayEdge(params.get("from"), "00:00:00"),
          dateTo: dayEdge(params.get("to"), "23:59:59"),
        }),
    status: results[params.get("result") ?? ""],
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
  const next = query.data?.next_cursor

  const change = (changes: Record<string, string>) => setParams((current) => {
    current.delete("after")
    for (const [name, value] of Object.entries(changes)) {
      if (value && value !== any) current.set(name, value)
      else current.delete(name)
    }
    return current
  }, { replace: true })
  const clear = () => change(Object.fromEntries(allFilters.map((name) => [name, ""])))
  const goTo = (cursor?: string) => setParams((current) => {
    if (cursor) current.set("after", cursor)
    else current.delete("after")
    return current
  })

  return (
    <>
      {runningHere.map((deployment) => <RunningDeployment key={deployment.id} deployment={deployment} />)}
      <Tray title="History" aside={used.length > 0 && <button type="button" onClick={clear} className={`${textLink} min-h-8`}>Clear filters</button>}>
        <Filters params={params} change={change} all={!place} />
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
        {(after || next) && (
          <div className="flex justify-end gap-2 border-t p-2">
            {after && <Button variant="quiet" onClick={() => goTo()}>Newest</Button>}
            <Button variant="outline" disabled={!next || query.isPlaceholderData} onClick={() => goTo(next)}>Older</Button>
          </div>
        )}
      </Tray>
    </>
  )
}

function Filters({ params, change, all }: { params: URLSearchParams; change: (changes: Record<string, string>) => void; all: boolean }) {
  const usedMore = moreFilters.filter((name) => params.get(name)).length
  const [open, setOpen] = useState(usedMore > 0)
  const projectID = params.get("project") ?? ""
  const projects = useQuery({ queryKey: queryKeys.applications, queryFn: ({ signal }) => api.applications(signal), enabled: all })
  const project = useQuery({ queryKey: queryKeys.application(projectID), queryFn: ({ signal }) => api.application(projectID, signal), enabled: all && Boolean(projectID) })
  const select = (label: string, name: string, options: Array<{ value: string; label: string }>, extra: Record<string, string> = {}) => (
    <AppSelect aria-label={label} options={options} value={params.get(name) || any} onValueChange={(value) => change({ ...extra, [name]: value })} className="min-w-0" />
  )
  const named = (first: string, items: ReadonlyArray<{ id: string; name: string }> = []) => [{ value: any, label: first }, ...items.map(({ id, name }) => ({ value: id, label: name }))]
  // Enter or leaving the field applies the text. Half a branch name matches nothing.
  const text = (name: string, control: object, type: string) => (
    <Input {...control} key={params.get(name)} type={type} defaultValue={params.get(name) ?? ""} className="min-w-0"
      onBlur={(event) => { if (event.target.value !== (params.get(name) ?? "")) change({ [name]: event.target.value.trim() }) }}
      onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur() }}
    />
  )

  return (
    <div className="border-b p-2">
      <div className="grid grid-cols-2 gap-2 md:flex md:*:w-52">
        {all && select("Project", "project", named("Every project", projects.data?.applications), { service: "", environment: "" })}
        {select("Result", "result", resultOptions)}
        {select("Started by", "by", starterOptions)}
        {all && <Button variant="quiet" aria-expanded={open} onClick={() => setOpen(!open)} className="md:w-auto!"><FunnelSimpleIcon />{usedMore ? `More filters (${usedMore})` : "More filters"}</Button>}
      </div>
      {all && open && (
        <div className="grid grid-cols-2 gap-3 px-1.5 pt-3.5 pb-1.5 lg:grid-cols-5">
          <Picker label="Service" hint={!projectID && "Pick a project first"}>{select("Service", "service", named("Every service", project.data?.services.filter(({ service_type }) => service_type === "application")))}</Picker>
          <Picker label="Environment" hint={!projectID && "Pick a project first"}>{select("Environment", "environment", named("Every environment", project.data?.environments))}</Picker>
          <Field label="Branch" hint="The full name">{(control) => text("branch", control, "text")}</Field>
          <Field label="From">{(control) => text("from", control, "date")}</Field>
          <Field label="To">{(control) => text("to", control, "date")}</Field>
        </div>
      )}
    </div>
  )
}

/** A select has its own name for screen readers, so the label here is for the eyes. */
function Picker({ label, hint, children }: { label: string; hint: string | false; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span aria-hidden="true" className="text-body font-semibold">{label}</span>
      {children}
      {hint && <p className="text-small text-muted-foreground">{hint}</p>}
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
