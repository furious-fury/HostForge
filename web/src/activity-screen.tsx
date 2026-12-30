import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { Link } from "react-router-dom"

import { api, type EventFilter, type PlatformEventDTO, queryKeys } from "@/api"
import { Field } from "@/components/field"
import { ArchiveIcon, DatabaseIcon, FolderIcon, FunnelSimpleIcon, GearSixIcon, GlobeIcon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { dayEdge, FilterInput, FilterSelect, type HistoryFilters, HistoryPager, named, Picker, useHistoryFilters } from "@/history-filters"
import { activityFailed, activityHref, activityKind, activityKinds, activityPlace, activityProblem, activityReason, activitySubject, activityTitle } from "@/lib/activity"
import { textLink } from "@/lib/links"

const pageSize = 50
const moreFilters = ["service", "from", "to"]
const allFilters = ["type", "result", "project", ...moreFilters]
const icons = { projects: FolderIcon, domains: GlobeIcon, databases: DatabaseIcon, backups: ArchiveIcon, settings: GearSixIcon }

/** docs/ui-revamp-plan.md, screen 21. */
export function ActivityScreen() {
  const filters = useHistoryFilters(allFilters)
  const { get, used, after, clear, goTo } = filters
  const filter: EventFilter = {
    feed: "activity",
    applicationID: get("project"),
    serviceID: get("service"),
    group: activityKinds.find(({ value }) => value === get("type"))?.value,
    result: get("result") === "failed" ? "failed" : get("result") === "ok" ? "ok" : undefined,
    dateFrom: dayEdge(get("from"), "00:00:00"),
    dateTo: dayEdge(get("to"), "23:59:59"),
    cursor: after,
    limit: pageSize,
  }
  const query = useQuery({
    queryKey: queryKeys.eventList(filter),
    queryFn: ({ signal }) => api.events(filter, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 15_000,
  })
  const events = query.data?.events ?? []

  return (
    <Page>
      <PageHeader title="Activity" actions={<Button asChild variant="outline"><Link to="/deployments">Open deployments</Link></Button>} />
      <Tray title="Everything except deploys" aside={used.length > 0 && <button type="button" onClick={clear} className={`${textLink} min-h-8`}>Clear filters</button>}>
        <Filters filters={filters} />
        <div aria-busy={query.isPlaceholderData || undefined} className="aria-busy:opacity-60">
          {query.isPending
            ? <LoadingRows label="Loading the activity" rows={8} />
            : !query.data
              ? <LoadError what="the activity" onRetry={() => after ? goTo() : void query.refetch()} />
              : events.length
                ? days(events).map(({ day, items }) => (
                    <section key={day} aria-label={day} className="border-b last:border-b-0">
                      <h3 className="border-b bg-tray px-4 py-2 text-small font-semibold text-muted-foreground">{day}</h3>
                      <ul className="divide-y">{items.map((event) => <EventRow key={event.id} event={event} />)}</ul>
                    </section>
                  ))
                : used.length || after
                  ? <EmptyState action={<Button variant="outline" onClick={clear}>Clear filters</Button>}>Nothing matches these filters.</EmptyState>
                  : <EmptyState>Nothing yet. Changes to projects, domains, databases, backups and settings show here.</EmptyState>}
        </div>
        <HistoryPager filters={filters} next={query.data?.next_cursor} busy={query.isPlaceholderData} />
      </Tray>
    </Page>
  )
}

function EventRow({ event }: { event: PlatformEventDTO }) {
  const Icon = icons[activityKind(event)]
  const href = activityHref(event)
  const title = activityTitle(event)
  const subject = activitySubject(event)
  const place = activityPlace(event)
  const reason = activityReason(event)

  return (
    <li className={`relative flex items-start gap-3 px-4 py-3 ${href ? "hover:bg-muted" : ""}`}>
      <Icon size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body">
          {/* The link covers the row, so a phone has a large target. */}
          {href ? <Link to={href} className="font-semibold outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-foreground">{title}</Link> : <span className="font-semibold">{title}</span>}
          {subject && <span className="min-w-0 font-mono text-small wrap-anywhere">{subject}</span>}
          {activityFailed(event) && <Status tone="bad">{activityProblem(event) ? "Problem" : "Failed"}</Status>}
        </p>
        {place && <p className="text-small break-words text-muted-foreground">{place}</p>}
        {reason && <p className="text-small">{reason}</p>}
      </div>
      <time dateTime={event.created_at} title={new Date(event.created_at).toLocaleString()} className="shrink-0 font-mono text-small leading-5 text-muted-foreground">
        {new Date(event.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
      </time>
    </li>
  )
}

function days(events: readonly PlatformEventDTO[]) {
  const today = new Date()
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  const groups: { day: string; items: PlatformEventDTO[] }[] = []
  for (const event of events) {
    const date = new Date(event.created_at)
    const day = date.toDateString() === today.toDateString() ? "Today"
      : date.toDateString() === yesterday.toDateString() ? "Yesterday"
      : date.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: date.getFullYear() === today.getFullYear() ? undefined : "numeric" })
    const last = groups.at(-1)
    if (last?.day === day) last.items.push(event)
    else groups.push({ day, items: [event] })
  }
  return groups
}

function Filters({ filters }: { filters: HistoryFilters }) {
  const usedMore = moreFilters.filter((name) => filters.get(name)).length
  const [open, setOpen] = useState(usedMore > 0)
  const projectID = filters.get("project") ?? ""
  const projects = useQuery({ queryKey: queryKeys.applications, queryFn: ({ signal }) => api.applications(signal) })
  const project = useQuery({ queryKey: queryKeys.application(projectID), queryFn: ({ signal }) => api.application(projectID, signal), enabled: Boolean(projectID) })

  return (
    <div className="border-b p-2">
      <div className="grid grid-cols-2 gap-2 md:flex md:*:w-52">
        <FilterSelect label="Project" name="project" first="Every project" options={named(projects.data?.applications)} filters={filters} reset={{ service: "" }} />
        <FilterSelect label="Type" name="type" first="Every type" options={activityKinds} filters={filters} />
        <FilterSelect label="Result" name="result" first="Any result" options={[{ value: "failed", label: "Failed" }, { value: "ok", label: "Worked" }]} filters={filters} />
        <Button variant="quiet" aria-expanded={open} onClick={() => setOpen(!open)} className="md:w-auto!"><FunnelSimpleIcon />{usedMore ? `More filters (${usedMore})` : "More filters"}</Button>
      </div>
      {open && (
        <div className="grid grid-cols-2 gap-3 px-1.5 pt-3.5 pb-1.5 *:first:col-span-2 lg:grid-cols-3 lg:*:first:col-span-1">
          <Picker label="Service" hint={!projectID && "Pick a project first"}><FilterSelect label="Service" name="service" first="Every service" options={named(project.data?.services)} filters={filters} /></Picker>
          <Field label="From">{(control) => <FilterInput name="from" type="date" control={control} filters={filters} />}</Field>
          <Field label="To">{(control) => <FilterInput name="to" type="date" control={control} filters={filters} />}</Field>
        </div>
      )}
    </div>
  )
}
