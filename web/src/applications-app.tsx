import { lazy, Suspense, useEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { api, queryKeys } from "@/api"
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom"
import { ApplicationTabs } from "@/components/application-tabs"
import { DatabaseIdentity } from "@/components/database-identity"
import { StackIdentity } from "@/components/stack-identity"
import {
  CaretRightIcon,
  CubeIcon,
  GlobeIcon,
  GearSixIcon,
  MagnifyingGlassIcon,
  PlusIcon,
} from "@/components/icons"
import { StatusBadge } from "@/components/status-badge"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Input } from "@/components/ui/input"
import { AppShell } from "@/app-shell"
import { Page } from "@/components/page"
import { EmptyState } from "@/components/states"
import { Tray } from "@/components/tray"
import "@/applications.css"

const loadOverview = () => import("@/overview-screen")
const loadApplicationActivity = () => import("@/application-activity")
const loadCreateApplication = () => import("@/create-application")
const loadDeployment = () => import("@/deployment-screen")
const loadDeployments = () => import("@/deployments-screen")
const loadService = () => import("@/service-screen")
const loadServiceLogs = () => import("@/service-logs-screen")
const loadServiceMetrics = () => import("@/service-metrics-screen")
const loadServiceVariables = () => import("@/service-variables-screen")
const loadServiceDomains = () => import("@/service-domains-screen")
const loadServiceSettings = () => import("@/service-settings-screen")
const loadOperations = () => import("@/operations-screens")
const loadObservability = () => import("@/observability-screen")
const loadPlatform = () => import("@/platform-screens")
const loadServices = () => import("@/services-router")
const loadSettings = () => import("@/settings-screens")
const routeModuleLoaders = [loadOverview, loadApplicationActivity, loadCreateApplication, loadDeployment, loadDeployments, loadService, loadServiceLogs, loadServiceMetrics, loadServiceVariables, loadServiceDomains, loadServiceSettings, loadOperations, loadObservability, loadPlatform, loadServices, loadSettings]

const OverviewScreen = lazy(() => loadOverview().then((module) => ({ default: module.OverviewScreen })))
const ApplicationActivity = lazy(() => loadApplicationActivity().then((module) => ({ default: module.ApplicationActivity })))
const CreateApplication = lazy(() => loadCreateApplication().then((module) => ({ default: module.CreateApplication })))
const AllDeploymentsScreen = lazy(() => loadDeployments().then((module) => ({ default: module.AllDeploymentsScreen })))
const ServiceDeploymentsScreen = lazy(() => loadDeployments().then((module) => ({ default: module.ServiceDeploymentsScreen })))
const DeploymentScreen = lazy(() => loadDeployment().then((module) => ({ default: module.DeploymentScreen })))
const ServiceScreen = lazy(() => loadService().then((module) => ({ default: module.ServiceScreen })))
const ServiceLogsScreen = lazy(() => loadServiceLogs().then((module) => ({ default: module.ServiceLogsScreen })))
const ServiceMetricsScreen = lazy(() => loadServiceMetrics().then((module) => ({ default: module.ServiceMetricsScreen })))
const ServiceVariablesScreen = lazy(() => loadServiceVariables().then((module) => ({ default: module.ServiceVariablesScreen })))
const ServiceDomainsScreen = lazy(() => loadServiceDomains().then((module) => ({ default: module.ServiceDomainsScreen })))
const ServiceSettingsScreen = lazy(() => loadServiceSettings().then((module) => ({ default: module.ServiceSettingsScreen })))
const DomainsScreen = lazy(() => loadOperations().then((module) => ({ default: module.DomainsScreen })))
const EnvironmentScreen = lazy(() => loadOperations().then((module) => ({ default: module.EnvironmentScreen })))
const ObservabilityScreen = lazy(() => loadObservability().then((module) => ({ default: module.ObservabilityScreen })))
const SystemStatusScreen = lazy(() => loadPlatform().then((module) => ({ default: module.SystemStatusScreen })))
const ServicesRouter = lazy(() => loadServices().then((module) => ({ default: module.ServicesRouter })))
const ApplicationSettings = lazy(() => loadSettings().then((module) => ({ default: module.ApplicationSettings })))
const GlobalSettings = lazy(() => loadSettings().then((module) => ({ default: module.GlobalSettings })))

function PageHeader({ eyebrow, title, description, children }: { eyebrow?: React.ReactNode; title: string; description: string; children?: React.ReactNode }) {
  return (
    <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-end">
      <div className="min-w-0">{eyebrow}<h1 className="text-3xl font-semibold tracking-[-0.035em]">{title}</h1><p className="mt-2 max-w-2xl text-sm text-muted-foreground">{description}</p></div>
      {children && <div className="flex flex-wrap gap-2 sm:ml-auto">{children}</div>}
    </div>
  )
}

function StatusPill({ status }: { status: string }) {
  const tone = status === "Healthy" || status === "Running" || status === "Live" || status.startsWith("Active in ") ? "success" : status === "Degraded" || status === "Failed" ? "warning" : "neutral"
  return <StatusBadge tone={tone}>{status}</StatusBadge>
}

function ScreenLoading() {
  return <main className="mx-auto w-full max-w-[1600px] animate-pulse px-4 py-7 sm:px-6 lg:px-8 lg:py-9" aria-busy="true" aria-label="Loading page"><div className="mb-7 h-8 w-52 rounded-md bg-muted" /><div className="h-72 rounded-xl border bg-card" /></main>
}

function NotFoundScreen() {
  return (
    <Page>
      <h1 className="text-title font-semibold tracking-tight">Page not found</h1>
      <Tray title="Nothing at this address">
        <EmptyState action={<Button asChild><Link to="/">Go to Overview</Link></Button>}>The page moved, or the address has a mistake.</EmptyState>
      </Tray>
    </Page>
  )
}

function ApplicationsList() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [filter, setFilter] = useState("All")
  const [query, setQuery] = useState("")
  const applicationsQuery = useQuery({ queryKey: queryKeys.applications, queryFn: ({ signal }) => api.applications(signal) })
  if (applicationsQuery.isPending) return <ScreenLoading />
  if (applicationsQuery.isError) return <main className="mx-auto w-full max-w-[1600px] px-4 py-16 sm:px-6 lg:px-8"><section className="rounded-xl border bg-card p-8 text-center"><h1 className="text-sm font-semibold">Projects could not be loaded</h1><p className="mt-2 text-xs text-muted-foreground">HostForge returned an error while loading project data.</p><Button className="mt-4" variant="outline" onClick={() => applicationsQuery.refetch()}>Retry</Button></section></main>
  const applications = applicationsQuery.data.applications.map((application) => {
    const production = application.environment_health?.find((environment) => environment.kind === "production")
    const activeEnvironment = application.environment_health?.find((environment) => environment.status === "healthy")
    const services = application.service_count || 0
    const healthy = application.healthy_service_count || 0
    const status = services === 0 ? "No services" : production?.status === "healthy" ? "Healthy" : activeEnvironment ? `Active in ${activeEnvironment.name}` : application.environment_health?.some((environment) => environment.status === "degraded") ? "Degraded" : "Not deployed"
    const view = application.archived ? "Archived" : production?.status === "healthy" ? "Production live" : activeEnvironment ? "Staging only" : application.environment_health?.some((environment) => environment.status === "degraded") ? "Needs attention" : "Setup needed"
    return { id: application.id, name: application.name, description: application.description, initials: application.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase(), services, healthy, domains: application.domain_count || 0, status, view, deployment: application.latest_deployment ? new Date(application.latest_deployment.created_at).toLocaleString() : "Never", updated: new Date(application.updated_at).toLocaleDateString() }
  })
  const visibleApplications = applications.filter((application) => (filter === "All" || application.view === filter) && [application.name, application.description].join(" ").toLowerCase().includes(query.toLowerCase()))

  return (
    <main className="mx-auto w-full max-w-[1600px] px-4 py-7 sm:px-6 lg:px-8 lg:py-9">
      <PageHeader title="Projects" description="Organize related services, deployments, domains and configuration.">
        {/* The top bar has this button from tablet size up, and an empty list has its own. */}
        {applications.length > 0 && <Button className="md:hidden" onClick={() => navigate("/projects/new")}><PlusIcon />New project</Button>}
      </PageHeader>

      <section className="overflow-hidden rounded-xl border bg-card">
        <header className="flex flex-col gap-3 border-b bg-muted/70 p-4 sm:flex-row sm:items-center">
          <div className="flex flex-wrap gap-1 rounded-lg border bg-card p-1">
            {["All", "Production live", "Staging only", "Needs attention", "Setup needed", "Archived"].map((item) => <button key={item} onClick={() => setFilter(item)} className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${filter === item ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>{item}</button>)}
          </div>
          <label className="relative sm:ml-auto sm:w-72"><MagnifyingGlassIcon className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={15} /><Input value={query} onChange={(event) => setQuery(event.target.value)} className="h-9 w-full rounded-md border bg-card pl-9 pr-3 text-xs outline-none placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/20" placeholder="Search projects" /></label>
        </header>

        <div className="overflow-x-auto">
          <Table className="w-full min-w-[880px] text-left">
            <TableHeader className="border-b text-[10px] uppercase tracking-[0.12em] text-muted-foreground"><TableRow><TableHead className="px-5 py-3 font-semibold">Project</TableHead><TableHead className="px-4 py-3 font-semibold">Services</TableHead><TableHead className="px-4 py-3 font-semibold">Status</TableHead><TableHead className="px-4 py-3 font-semibold">Latest deployment</TableHead><TableHead className="px-4 py-3 font-semibold">Domains</TableHead><TableHead className="px-4 py-3 font-semibold">Updated</TableHead><TableHead className="px-5 py-3 text-right font-semibold">Actions</TableHead></TableRow></TableHeader>
            <TableBody className="divide-y">
              {visibleApplications.map((application) => (
                <TableRow key={application.id} className="group hover:bg-muted/35">
                  <TableCell className="px-5 py-4"><Link to={`/projects/${application.id}`} onPointerEnter={() => queryClient.prefetchQuery({ queryKey: queryKeys.application(application.id), queryFn: ({ signal }) => api.application(application.id, signal) })} onFocus={() => queryClient.prefetchQuery({ queryKey: queryKeys.application(application.id), queryFn: ({ signal }) => api.application(application.id, signal) })} className="flex items-center gap-3"><span className="grid size-9 place-items-center rounded-lg bg-primary text-[11px] font-bold text-primary-foreground">{application.initials}</span><span><span className="block text-xs font-semibold group-hover:underline">{application.name}</span><span className="mt-1 block max-w-72 truncate text-[11px] text-muted-foreground">{application.description}</span></span></Link></TableCell>
                  <TableCell className="px-4 py-4"><p className="text-xs font-medium tabular-nums">{application.services}</p><p className="mt-1 text-[11px] text-muted-foreground">{application.services ? `${application.healthy} healthy` : "None added"}</p></TableCell>
                  <TableCell className="px-4 py-4"><StatusPill status={application.status} /></TableCell>
                  <TableCell className="px-4 py-4 text-xs text-muted-foreground">{application.deployment}</TableCell>
                  <TableCell className="px-4 py-4"><Link to={"/projects/" + application.id + "/domains"} className="flex items-center gap-1.5 text-xs font-medium hover:underline"><GlobeIcon size={14} className="text-muted-foreground" />{application.domains}</Link></TableCell>
                  <TableCell className="px-4 py-4 text-xs text-muted-foreground">{application.updated}</TableCell>
                  <TableCell className="px-5 py-4 text-right"><Button asChild variant="ghost" size="sm"><Link to={"/projects/" + application.id + "/settings"}>Settings</Link></Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        {!visibleApplications.length && <div className="grid place-items-center px-6 py-16 text-center"><span className="grid size-11 place-items-center rounded-xl border bg-muted"><MagnifyingGlassIcon size={20} /></span>{applications.length ? <><p className="mt-4 text-sm font-semibold">No projects match this view</p><p className="mt-1 text-xs text-muted-foreground">{query ? `No results found for “${query}” within ${filter === "All" ? "your projects" : `the ${filter.toLowerCase()} category`}.` : `You do not currently have any projects in the ${filter.toLowerCase()} category.`}</p><Button className="mt-4" size="sm" variant="outline" onClick={() => { setFilter("All"); setQuery("") }}>View all projects</Button></> : <><p className="mt-4 text-sm font-semibold">No projects yet</p><p className="mt-1 text-xs text-muted-foreground">Create a project to group related services, environments, deployments, and domains.</p><Button className="mt-4" size="sm" onClick={() => navigate("/projects/new")}><PlusIcon />New project</Button></>}</div>}
        <footer className="flex items-center justify-between border-t bg-muted/30 px-5 py-3 text-[11px] text-muted-foreground"><span>{visibleApplications.length} of {applications.length} projects</span><span>Updated just now</span></footer>
      </section>
    </main>
  )
}

function ApplicationOverview({ applicationID }: { applicationID: string }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const applicationQuery = useQuery({ queryKey: queryKeys.application(applicationID), queryFn: ({ signal }) => api.application(applicationID, signal) })
  if (applicationQuery.isPending) return <ScreenLoading />
  if (applicationQuery.isError) return <main className="mx-auto w-full max-w-[1600px] px-4 py-16 sm:px-6 lg:px-8"><section className="rounded-xl border bg-card p-8 text-center"><h1 className="text-sm font-semibold">Project could not be loaded</h1><p className="mt-2 text-xs text-muted-foreground">It may have been removed or the server is unavailable.</p><Button className="mt-4" variant="outline" onClick={() => applicationQuery.refetch()}>Retry</Button></section></main>
  const { application, environments, services } = applicationQuery.data
  const initials = application.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()
  const base = "/projects/" + application.id
  return (
    <main className="mx-auto w-full max-w-[1600px] px-4 py-7 sm:px-6 lg:px-8 lg:py-9">
      <PageHeader eyebrow={<p className="mb-2 text-xs font-medium text-muted-foreground">{application.archived ? "Archived" : "Active project"}</p>} title={application.name} description={application.description || "No description provided."}>
        <Button variant="outline" onClick={() => navigate(base + "/settings")}><GearSixIcon /> Settings</Button>
        <Button onClick={() => navigate(base + "/services/new")}><PlusIcon /> Add service</Button>
      </PageHeader>
      <div className="mb-5 flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center">
        <span className="grid size-11 place-items-center rounded-xl bg-primary text-sm font-bold text-primary-foreground">{initials}</span>
        <div><p className="text-xs font-medium">{services.length} {services.length === 1 ? "service" : "services"}</p><p className="mt-1 text-xs text-muted-foreground">{environments.map((environment) => environment.name).join(" · ")}</p></div>
        <div className="sm:ml-auto sm:text-right"><p className="text-xs font-medium">Last updated</p><p className="mt-1 text-xs text-muted-foreground">{new Date(application.updated_at).toLocaleString()}</p></div>
      </div>
      <ApplicationTabs active="Overview" applicationID={applicationID} />
      <section className="overflow-hidden rounded-xl border bg-card">
        <header className="flex min-h-14 items-center border-b bg-muted/75 px-5"><div><h2 className="text-sm font-semibold">Services</h2><p className="mt-0.5 text-xs text-muted-foreground">Deployable components in this project</p></div><Button className="ml-auto" variant="quiet" size="sm" onClick={() => navigate(base + "/services")}>View all <CaretRightIcon /></Button></header>
        {services.length ? <div className="divide-y">{services.map((service) => <Link key={service.id} to={base + "/services/" + service.id} onPointerEnter={() => queryClient.prefetchQuery({ queryKey: queryKeys.service(service.id), queryFn: ({ signal }) => api.service(service.id, signal) })} onFocus={() => queryClient.prefetchQuery({ queryKey: queryKeys.service(service.id), queryFn: ({ signal }) => api.service(service.id, signal) })} className="flex items-center gap-3 px-5 py-4 hover:bg-muted/35">{service.service_type === "database" ? <DatabaseIdentity engine={service.stack_kind} label={service.stack_label} showLabel={false} /> : <StackIdentity kind={service.stack_kind} label={service.stack_label} showLabel={false} />}<span className="min-w-0"><span className="block truncate text-xs font-semibold">{service.name}</span><span className="mt-1 block truncate text-[11px] text-muted-foreground">{service.service_type === "database" ? "HostForge managed database" : service.repo_url}</span><span className="mt-1 block truncate text-[10px] font-medium text-muted-foreground">{service.stack_label || service.stack_kind || "Stack not detected yet"}</span></span><span className="ml-auto font-mono text-[10px] text-muted-foreground">:{service.internal_port}</span></Link>)}</div> : <div className="px-6 py-14 text-center"><CubeIcon className="mx-auto text-muted-foreground" size={24} /><p className="mt-3 text-sm font-semibold">No services yet</p><p className="mt-1 text-xs text-muted-foreground">Connect a repository to create the first deployable service.</p><Button className="mt-4" onClick={() => navigate(base + "/services/new")}><PlusIcon /> Add service</Button></div>}
      </section>
    </main>
  )
}

/** The screens that follow docs/design-system.md. */
function newScreen(path: string) {
  if (path === "/") return <OverviewScreen />

  const [root, projectID, environmentID, serviceID, tab, deploymentID, ...more] = path.split("/").filter(Boolean)
  if (root === "deployments" && !environmentID) return projectID ? <DeploymentScreen deploymentID={projectID} /> : <AllDeploymentsScreen />
  // The deployments of one project are a filter of all deployments.
  if (root === "projects" && environmentID === "deployments" && !serviceID) return <Navigate replace to={`/deployments?project=${projectID}`} />

  // Today's other project pages start with "services".
  if (root !== "projects" || !serviceID || environmentID === "services" || more.length) return undefined
  const place = { projectID, environmentID, serviceID }
  if (!tab) return <ServiceScreen place={place} />
  if (tab === "deployments") return deploymentID ? <DeploymentScreen deploymentID={deploymentID} /> : <ServiceDeploymentsScreen place={place} />
  if (deploymentID) return undefined
  if (tab === "logs") return <ServiceLogsScreen place={place} />
  if (tab === "metrics") return <ServiceMetricsScreen place={place} />
  if (tab === "variables") return <ServiceVariablesScreen place={place} />
  if (tab === "domains") return <ServiceDomainsScreen place={place} />
  if (tab === "settings") return <ServiceSettingsScreen place={place} />
}

export default function ApplicationsApp() {
  const { pathname: path } = useLocation()
  useEffect(() => {
    if (import.meta.env.MODE === "test") return
    const warmRoutes = () => { void Promise.allSettled(routeModuleLoaders.map((load) => load())) }
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(warmRoutes, { timeout: 1500 })
      return () => window.cancelIdleCallback(id)
    }
    const id = globalThis.setTimeout(warmRoutes, 250)
    return () => globalThis.clearTimeout(id)
  }, [])
  const applicationsList = path === "/projects" || path === "/projects/"
  const creatingApplication = path === "/projects/new"
  const observability = path === "/observability"
  const globalSettings = path === "/settings"
  const systemStatus = path === "/health"
  const applicationMatch = path.match(/^\/projects\/([^/]+)/)
  const applicationID = applicationMatch?.[1]
  const applicationBase = applicationID ? "/projects/" + applicationID : ""
  const applicationSettings = path === applicationBase + "/settings"
  const applicationActivity = path === applicationBase + "/activity"
  const applicationEnvironment = path === applicationBase + "/environment"
  const applicationDomains = path === applicationBase + "/domains"
  const serviceArea = Boolean(applicationBase) && path.startsWith(applicationBase + "/services")
  const applicationOverview = /^\/projects\/[^/]+\/?$/.test(path) && path !== "/projects/new"

  // Screens from before docs/design-system.md. A route leaves this list when its screen is rebuilt.
  const oldScreen = systemStatus ? <SystemStatusScreen />
    : globalSettings ? <GlobalSettings />
    : applicationSettings ? <ApplicationSettings applicationID={applicationID!} />
    : observability ? <ObservabilityScreen />
    : applicationActivity ? <ApplicationActivity applicationID={applicationID!} />
    : applicationEnvironment ? <EnvironmentScreen applicationID={applicationID!} />
    : applicationDomains ? <DomainsScreen applicationID={applicationID!} />
    : serviceArea ? <ServicesRouter path={path} />
    : creatingApplication ? <CreateApplication />
    : applicationOverview && applicationID ? <ApplicationOverview applicationID={applicationID} />
    : applicationsList ? <ApplicationsList />
    : undefined

  return (
    <AppShell>
      <Suspense fallback={<ScreenLoading />}>
        {newScreen(path) ?? (oldScreen ? <div className="hf-old-screens">{oldScreen}</div> : <NotFoundScreen />)}
      </Suspense>
    </AppShell>
  )
}
