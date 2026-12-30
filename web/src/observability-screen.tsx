import { keepPreviousData, useQuery } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { Link } from "react-router-dom"

import { api, type HostMinuteDTO, type HTTPRequestDTO, queryKeys, type RequestFilter } from "@/api"
import { AppSelect } from "@/components/app-select"
import { DataTable } from "@/components/data-table"
import { Facts } from "@/components/facts"
import { HistoryChart, networkUnits, percentUnits, type Unit } from "@/components/history-chart"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { RouteTabs } from "@/components/route-tabs"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { When } from "@/components/when"
import { FilterInput, FilterSelect, type HistoryFilters, HistoryPager, named, useHistoryFilters } from "@/history-filters"
import { stepStats } from "@/lib/deployments"
import { elapsedTime, formatRate, percentText, relativeTime } from "@/lib/format"
import { textLink } from "@/lib/links"

const hour = 3_600_000
// The server keeps 30 days.
const ranges = [
  { value: "1h", label: "Last hour", words: "in the last hour", hours: 1 },
  { value: "24h", label: "Last 24 hours", words: "in the last 24 hours", hours: 24 },
  { value: "7d", label: "Last 7 days", words: "in the last 7 days", hours: 7 * 24 },
  { value: "30d", label: "Last 30 days", words: "in the last 30 days", hours: 30 * 24 },
]
type Range = (typeof ranges)[number]

const pages = { Server: "/observability", Deploys: "/observability/deploys", Requests: "/observability/requests" }
export type ObservabilityTab = keyof typeof pages

const filterNames = { Server: [], Deploys: ["project", "service"], Requests: ["result", "method", "path"] }

/** docs/ui-revamp-plan.md, screen 22. */
export function ObservabilityScreen({ tab }: { tab: ObservabilityTab }) {
  const filters = useHistoryFilters(filterNames[tab])
  const range = ranges.find(({ value }) => value === filters.get("range")) ?? ranges[1]
  const Part = { Server, Deploys, Requests }[tab]

  return (
    <Page>
      <PageHeader title="Observability" actions={<AppSelect aria-label="Time range" options={ranges} value={range.value} onValueChange={(value) => filters.change({ range: value })} className="w-44" />} />
      {/* The time range stays the same between the tabs. */}
      <RouteTabs active={tab} label="Observability navigation" className="mb-0" tabs={Object.entries(pages).map(([label, href]) => ({ label, href: filters.get("range") ? `${href}?range=${range.value}` : href }))} />
      <Part range={range} filters={filters} />
    </Page>
  )
}

type PartProps = { range: Range; filters: HistoryFilters }

function Server({ range }: PartProps) {
  const query = useQuery({ queryKey: queryKeys.observability("server", range.hours), queryFn: ({ signal }) => api.serverHistory(range.hours, signal), placeholderData: keepPreviousData, refetchInterval: 60_000 })
  if (query.isPending) return <Tray title="Server"><LoadingRows label="Loading the server history" rows={5} /></Tray>
  if (!query.data) return <Tray title="Server"><LoadError what="the server history" onRetry={() => void query.refetch()} /></Tray>

  const { samples, supported } = query.data
  const last = samples.at(-1)
  if (!last) {
    return (
      <Tray title="Server">
        <EmptyState action={supported && range.value !== "30d" && <Button asChild variant="outline"><Link to="/observability?range=30d">Look at 30 days</Link></Button>}>
          {supported ? "No numbers from this time. HostForge saves one every minute while it runs." : "This server does not report its CPU, memory, disk and network use."}
        </EmptyState>
      </Tray>
    )
  }

  const chart = minuteChart(last.at, query.dataUpdatedAt, range)
  const measure = (name: Exclude<keyof HostMinuteDTO, "at">) => samples.map((sample) => ({ at: Date.parse(sample.at), value: sample[name] }))

  return (
    <>
      <p className="text-body text-muted-foreground">
        {chart.live ? "HostForge saves one number every minute and keeps it for 30 days. An empty column means it did not run." : `New numbers do not come. The last ones are from ${relativeTime(last.at)}.`}
      </p>
      <div aria-busy={query.isPlaceholderData || undefined} className="grid gap-4 aria-busy:opacity-60 xl:grid-cols-2">
        <HistoryChart {...chart} title="CPU" hint="Of all cores" measures={measure("cpu_pct")} format={percentText} units={percentUnits} top={100} />
        <HistoryChart {...chart} title="Memory" measures={measure("memory_pct")} format={percentText} units={percentUnits} top={100} />
        <HistoryChart {...chart} title="Network in" measures={measure("rx_bps")} format={formatRate} units={networkUnits} />
        <HistoryChart {...chart} title="Network out" measures={measure("tx_bps")} format={formatRate} units={networkUnits} />
        <div className="xl:col-span-2"><HistoryChart {...chart} title="Disk" measures={measure("disk_pct")} format={percentText} units={percentUnits} top={100} /></div>
      </div>
    </>
  )
}

/** A new minute is at most a few minutes old. An older one means that new ones do not come. */
function minuteChart(last: string, now: number, range: Range) {
  const newest = Date.parse(last)
  const live = now - newest < 4 * 60_000
  return { end: live ? newest : now, live, length: range.hours * hour, empty: "No numbers from this time." }
}

const timeUnits: readonly [Unit, Unit] = [["s", 1000], ["m", 60_000]]

function Deploys({ range, filters }: PartProps) {
  const projectID = filters.get("project")
  const serviceID = filters.get("service")
  const projects = useQuery({ queryKey: queryKeys.applications, queryFn: ({ signal }) => api.applications(signal) })
  const project = useQuery({ queryKey: queryKeys.application(projectID ?? ""), queryFn: ({ signal }) => api.application(projectID!, signal), enabled: Boolean(projectID) })
  const filter = { hours: range.hours, applicationID: projectID, serviceID }
  const query = useQuery({ queryKey: queryKeys.observability("deploys", filter), queryFn: ({ signal }) => api.deployStats(filter, signal), placeholderData: keepPreviousData, refetchInterval: 15_000 })

  const stats = query.data?.deploys
  const steps = stepStats(stats?.steps ?? [])
  const slowest = steps.reduce<(typeof steps)[number] | undefined>((most, step) => step.typical > (most?.typical ?? 0) ? step : most, undefined)
  const failedParams = new URLSearchParams({ result: "failed", ...(projectID && { project: projectID }), ...(serviceID && { service: serviceID }) })
  const time = (milliseconds: number) => milliseconds ? elapsedTime(milliseconds) : "None"

  return (
    <>
      <Tray title="Deploys" aside={<ClearFilters filters={filters} />}>
        <div className="grid grid-cols-2 gap-2 border-b p-2 md:flex md:*:w-52">
          <FilterSelect label="Project" name="project" first="Every project" options={named(projects.data?.applications)} filters={filters} reset={{ service: "" }} />
          {projectID && <FilterSelect label="Service" name="service" first="Every service" options={named(project.data?.services.filter(({ service_type }) => service_type === "application"))} filters={filters} />}
        </div>
        {query.isPending
          ? <LoadingRows label="Loading the deploys" />
          : !stats
            ? <LoadError what="the deploys" onRetry={() => void query.refetch()} />
            : stats.ended
              ? <Facts items={[
                  { label: "Ended", value: <Big>{stats.ended}</Big> },
                  { label: "Failed", value: <Big>{stats.failed ? <Link to={`/deployments?${failedParams}`} className={textLink}>{stats.failed}</Link> : 0}</Big> },
                  { label: "Usual time", value: <Big>{time(stats.typical_ms)}</Big> },
                  { label: "Longest", value: <Big>{time(stats.longest_ms)}</Big> },
                  { label: "Slowest step", value: <Big>{slowest ? slowest.label : "None"}</Big> },
                ]} />
              : <EmptyState>{`No deploy ended ${range.words}.`}</EmptyState>}
      </Tray>
      {stats && stats.times.length > 0 && (
        <HistoryChart
          title="Time of each deploy" hint="Only the ones that worked"
          measures={stats.times.map(({ at, duration_ms }) => ({ at: Date.parse(at), value: duration_ms }))}
          end={query.dataUpdatedAt} live length={range.hours * hour} format={elapsedTime} units={timeUnits} nowLabel="Last"
        />
      )}
      {steps.length > 0 && <Tray title="Steps"><DataTable label="Steps of a deploy" columns={stepColumns} rows={steps} rowKey={({ label }) => label} /></Tray>}
    </>
  )
}

type StepRow = ReturnType<typeof stepStats>[number]
const stepTime = (milliseconds: number) => milliseconds && milliseconds < 1000 ? "<1s" : elapsedTime(milliseconds)

const stepColumns = [
  { label: "Step", render: (step: StepRow) => step.label },
  { label: "Usual time", render: (step: StepRow) => stepTime(step.typical), mono: true },
  { label: "Longest", render: (step: StepRow) => stepTime(step.longest), mono: true },
  { label: "Failed", render: (step: StepRow) => step.failed, mono: true },
]

const countUnits: readonly [Unit, Unit] = [["", 1], ["", 1]]
const answerUnits: readonly [Unit, Unit] = [[" ms", 1], [" s", 1000]]

function RequestCharts({ range }: { range: Range }) {
  const query = useQuery({ queryKey: queryKeys.observability("request-history", range.hours), queryFn: ({ signal }) => api.requestHistory(range.hours, signal), placeholderData: keepPreviousData, refetchInterval: 60_000 })
  if (query.isPending) return <Tray title="Requests per minute"><LoadingRows label="Loading the charts" rows={3} /></Tray>
  if (!query.data) return <Tray title="Requests per minute"><LoadError what="the charts" onRetry={() => void query.refetch()} /></Tray>

  const { minutes } = query.data
  const last = minutes.at(-1)
  if (!last) return <Tray title="Requests per minute"><EmptyState>No numbers from this time. HostForge saves them every minute while it runs.</EmptyState></Tray>
  const chart = minuteChart(last.at, query.dataUpdatedAt, range)
  return (
    <div aria-busy={query.isPlaceholderData || undefined} className="grid gap-4 aria-busy:opacity-60 xl:grid-cols-2">
      <HistoryChart {...chart} title="Requests per minute" measures={minutes.map(({ at, requests }) => ({ at: Date.parse(at), value: requests }))} format={(value) => value.toLocaleString()} units={countUnits} />
      <HistoryChart {...chart} title="Response time" hint="95 of 100 are faster" measures={minutes.flatMap(({ at, p95_ms }) => p95_ms === null ? [] : [{ at: Date.parse(at), value: p95_ms }])} format={(value) => `${value.toLocaleString()} ms`} units={answerUnits} />
    </div>
  )
}

const results: Record<string, RequestFilter["statusClass"]> = { worked: "success", refused: "client_error", failed: "server_error" }
const resultOptions = [{ value: "worked", label: "Worked" }, { value: "refused", label: "Refused" }, { value: "failed", label: "HostForge failed" }]
const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"]

function Requests({ range, filters }: PartProps) {
  const summary = useQuery({ queryKey: queryKeys.observability("summary", range.hours), queryFn: ({ signal }) => api.observabilitySummary(range.hours, signal), placeholderData: keepPreviousData, refetchInterval: 15_000 })
  const method = filters.get("method")
  const filter: RequestFilter = { statusClass: results[filters.get("result") ?? ""], method: methods.includes(method ?? "") ? method : undefined, path: filters.get("path"), cursor: filters.after, limit: 50 }
  const query = useQuery({
    queryKey: queryKeys.observability("requests", range.hours, filter),
    queryFn: ({ signal }) => api.observabilityRequests({ ...filter, dateFrom: new Date(Date.now() - range.hours * hour).toISOString() }, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 15_000,
  })
  const numbers = summary.data?.summary
  const rows = query.data?.requests ?? []
  // The server keeps a number of requests, not a time.
  const oldest = numbers?.http_oldest_at
  const cutShort = oldest && Date.parse(oldest) > summary.dataUpdatedAt - range.hours * hour

  return (
    <>
      <Tray title="HostForge requests">
        {summary.isPending
          ? <LoadingRows label="Loading the numbers" rows={2} />
          : !numbers
            ? <LoadError what="the numbers" onRetry={() => void summary.refetch()} />
            : <Facts items={[
                { label: "Requests", value: <Big>{numbers.http_request_count.toLocaleString()}</Big> },
                { label: "HostForge failed", value: <Big>{numbers.http_server_error_count.toLocaleString()}</Big> },
                { label: "Refused", value: <Big>{(numbers.http_error_count - numbers.http_server_error_count).toLocaleString()}</Big> },
                { label: "Usual time", value: <Big>{numbers.http_duration_p50_ms} ms</Big> },
                { label: "95 of 100 are faster than", value: <Big>{numbers.http_duration_p95_ms} ms</Big> },
              ]} />}
        <p className="border-t p-3.5 text-body text-muted-foreground">
          Requests to HostForge itself: from this dashboard, from GitHub and from scripts. Visits to your apps are not in here.
          {cutShort && ` These numbers and the list cover the last 5,000 requests. The oldest is from ${relativeTime(oldest)}.`}
        </p>
      </Tray>
      <RequestCharts range={range} />
      <Tray title="List" aside={<ClearFilters filters={filters} />}>
        <div className="grid grid-cols-2 gap-2 border-b p-2 *:last:col-span-2 md:flex md:*:w-52">
          <FilterSelect label="Result" name="result" first="Any result" options={resultOptions} filters={filters} />
          <FilterSelect label="Method" name="method" first="Any method" options={methods.map((value) => ({ value, label: value }))} filters={filters} />
          <FilterInput name="path" type="search" control={{ "aria-label": "Path", placeholder: "Path, such as /hooks" }} filters={filters} />
        </div>
        <div aria-busy={query.isPlaceholderData || undefined} className="aria-busy:opacity-60">
          {query.isPending
            ? <LoadingRows label="Loading the requests" rows={8} />
            : !query.data
              ? <LoadError what="the requests" onRetry={() => filters.after ? filters.goTo() : void query.refetch()} />
              : rows.length
                ? <DataTable label="Requests" columns={requestColumns} rows={rows} rowKey={({ id }) => String(id)} />
                : <EmptyState action={filters.used.length > 0 && <Button variant="outline" onClick={filters.clear}>Clear filters</Button>}>{filters.used.length ? "No request matches these filters." : `No requests ${range.words}.`}</EmptyState>}
        </div>
        <HistoryPager filters={filters} next={query.data?.next_cursor} busy={query.isPlaceholderData} />
      </Tray>
    </>
  )
}

const requestColumns = [
  { label: "Request", render: (item: HTTPRequestDTO) => <span className="font-mono text-small font-normal wrap-anywhere"><strong className="font-semibold">{item.method}</strong> {item.path}</span> },
  { label: "Result", render: (item: HTTPRequestDTO) => <Status tone={item.status >= 500 ? "bad" : item.status >= 400 ? "warning" : "good"}>{item.status}</Status> },
  { label: "Took", render: (item: HTTPRequestDTO) => <span className="whitespace-nowrap">{item.duration_ms} ms</span>, mono: true },
  { label: "When", render: (item: HTTPRequestDTO) => <When at={item.started_at} />, mono: true },
  { label: "ID in the server log", render: (item: HTTPRequestDTO) => item.request_id, mono: true, hideOnPhone: true },
]

function ClearFilters({ filters }: { filters: HistoryFilters }) {
  return filters.used.length > 0 && <button type="button" onClick={filters.clear} className={`${textLink} min-h-8`}>Clear filters</button>
}

function Big({ children }: { children: ReactNode }) {
  return <strong className="font-mono text-number font-semibold">{children}</strong>
}
