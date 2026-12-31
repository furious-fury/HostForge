import { useQuery } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { Link, Navigate } from "react-router-dom"

import { api, APIError, type DeploymentDTO, queryKeys, type ServiceDTO, type ServiceEnvironmentStateDTO } from "@/api"
import { EnvironmentSwitch } from "@/components/environment-switch"
import { Facts } from "@/components/facts"
import { ArrowClockwiseIcon, PauseIcon, PlayIcon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { ServiceTabs } from "@/components/service-tabs"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { WebAddress } from "@/components/web-address"
import { When } from "@/components/when"
import { DeploymentStatus } from "@/deployment-parts"
import { isRunning, shortHash } from "@/lib/deployments"
import { deploymentPath, servicePath, type ServicePlace, serviceTabPath, textLink } from "@/lib/links"
import { newestFirst, type ProjectDetail, type ServiceRow, serviceRows } from "@/lib/services"
import { useRefreshAfterDeploys } from "@/project-queries"
import { DeployAction, RestartAction, StopAction } from "@/service-parts"

export type ServicePageData = {
  project: ProjectDetail
  place: ServicePlace
  /** The name of the environment. */
  environment: string
  service: ServiceDTO
  row: ServiceRow
  /** What the server knows about the app in this environment. */
  state?: ServiceEnvironmentStateDTO
  /** The five newest deployments here, newest first. */
  latest: DeploymentDTO[]
}

const shownDeployments = 5

const tabPaths = { Overview: "", Deployments: "/deployments", Logs: "/logs", Metrics: "/metrics", Variables: "/variables", Domains: "/domains", Backups: "/backups", Settings: "/settings" }

type ServicePageProps = {
  place: ServicePlace
  tab: keyof typeof tabPaths
  children: (data: ServicePageData) => ReactNode
  /** For an app without a branch in this environment. Without this, the page asks for one. */
  notSetUp?: (data: Omit<ServicePageData, "row">) => ReactNode
}

/** The header and tabs that every page of an app shares. docs/ui-revamp-plan.md, screens 12 to 19. */
export function ServicePage({ place, tab, children, notSetUp }: ServicePageProps) {
  const { projectID, environmentID, serviceID } = place
  const filter = { serviceID, environmentID, limit: shownDeployments }
  const projectQuery = useQuery({ queryKey: queryKeys.application(projectID), queryFn: ({ signal }) => api.application(projectID, signal), refetchInterval: 15_000 })
  const serviceQuery = useQuery({ queryKey: queryKeys.service(serviceID), queryFn: ({ signal }) => api.service(serviceID, signal), refetchInterval: 15_000 })
  const deploymentsQuery = useQuery({
    queryKey: queryKeys.deploymentList(filter),
    queryFn: ({ signal }) => api.deployments(filter, signal),
    refetchInterval: ({ state }) => state.data?.deployments.some(isRunning) ? 3_000 : 15_000,
  })
  useRefreshAfterDeploys()

  const queries = [projectQuery, serviceQuery, deploymentsQuery]
  const project = projectQuery.data
  const service = serviceQuery.data?.service
  if (!project || !service || !deploymentsQuery.data) return <ServiceNotLoaded name={service?.name} title={tab} queries={queries} />
  // applications-app.tsx opens the page of a database for the tabs that both have.
  if (service.service_type === "database") return <Navigate replace to={tab === "Settings" ? serviceTabPath(place, "settings") : servicePath(place)} />

  const environment = project.environments.find(({ id }) => id === environmentID)
  if (!environment) return <Navigate replace to={`/projects/${projectID}/services/${serviceID}`} />

  const latest = newestFirst(deploymentsQuery.data.deployments)
  const row = serviceRows([project], [serviceQuery.data!], latest).find((item) => item.serviceID === serviceID && item.environmentID === environmentID)
  const state = serviceQuery.data!.environment_states.find((item) => item.environment_id === environmentID)
  const data = { project, place, environment: environment.name, service, state, latest }

  return (
    <Page>
      <PageHeader
        title={service.name}
        context={<EnvironmentSwitch active={environment.name} environments={project.environments.map(({ id, name }) => ({ label: name, href: servicePath({ ...place, environmentID: id }) + tabPaths[tab] }))} />}
        actions={row && <ServiceActions row={row} />}
      />
      {row && <ServiceFacts row={row} live={state?.active_deployment} />}
      <ServiceTabs active={tab} place={place} backups={serviceQuery.data!.has_files_to_back_up || tab === "Backups"} />
      {row
        ? children({ ...data, row })
        : notSetUp?.(data) ?? (
          <Tray title="Not set up">
            <EmptyState action={<Button asChild><Link to={serviceTabPath(place, "settings")}>Choose a branch</Link></Button>}>
              {service.name} does not run in {environment.name}. Choose a branch, and you can deploy it here.
            </EmptyState>
          </Tray>
        )}
    </Page>
  )
}

type ServiceNotLoadedProps = { name?: string; title: string; queries: ReadonlyArray<{ isError: boolean; data: unknown; error: Error | null; refetch: () => unknown }> }

/** Says that a service is loading, gone, or not reachable. */
export function ServiceNotLoaded({ name = "Service", title, queries }: ServiceNotLoadedProps) {
  const failed = queries.find((query) => query.isError && !query.data)
  const gone = failed?.error instanceof APIError && failed.error.status === 404
  return (
    <Page>
      <h1 className="text-title font-semibold tracking-tight">{name}</h1>
      <Tray title={title}>
        {gone
          ? <EmptyState action={<Button asChild variant="outline"><Link to="/projects">Open projects</Link></Button>}>This service does not exist any more.</EmptyState>
          : failed
            ? <LoadError what="this service" onRetry={() => queries.forEach((query) => query.isError && void query.refetch())} />
            : <LoadingRows label="Loading the service" rows={5} />}
      </Tray>
    </Page>
  )
}

function neverDeployed(row: ServiceRow) {
  return row.state === "not deployed" && !row.lastDeployment
}

/** Without any deploy, the empty page has the one Deploy button. */
function ServiceActions({ row }: { row: ServiceRow }) {
  if (neverDeployed(row)) return null
  const stopped = row.state === "stopped"
  const updating = row.state === "changing"
  const hasContainer = row.state !== "not deployed" && !row.needsDeploy
  return (
    <>
      {hasContainer && !stopped && <StopAction row={row} trigger={<Button variant="outline" disabled={updating}><PauseIcon />Stop</Button>} />}
      {hasContainer && <RestartAction row={row} trigger={<Button variant="outline" disabled={updating}>{stopped ? <PlayIcon /> : <ArrowClockwiseIcon />}{stopped ? "Start" : "Restart"}</Button>} />}
      {row.canDeploy && <DeployAction row={row} watch trigger={<Button>Deploy</Button>} />}
    </>
  )
}

function ServiceFacts({ row, live }: { row: ServiceRow; live?: DeploymentDTO }) {
  const last = row.lastDeployment
  return (
    <Facts
      card
      items={[
        { label: "Now", value: <Status tone={row.status.tone}>{row.status.label}</Status> },
        { label: "Last deploy", value: last
          ? <Link to={deploymentPath(last)} className={`${textLink} inline-flex flex-wrap items-center gap-x-2 gap-y-1`}><DeploymentStatus deployment={last} /><span className="font-mono text-small font-normal text-muted-foreground"><When at={last.created_at} /></span></Link>
          : "None yet" },
        { label: "Live version", mono: true, value: live
          ? <Link to={deploymentPath(live)} title={live.commit_message} className="focus-ring rounded-control hover:underline">{[shortHash(live), live.branch].filter(Boolean).join(" on ")}</Link>
          : "None" },
        { label: "Address", mono: true, value: row.url ? <WebAddress url={row.url} copy /> : "None" },
      ]}
    />
  )
}
