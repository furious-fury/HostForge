import { useQueries, useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { Link } from "react-router-dom"

import { api, type DeploymentDTO, type HostSampleDTO, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { History, Meter } from "@/components/blocks"
import { DataTable } from "@/components/data-table"
import { ArrowClockwiseIcon, DeployIcon, PlayIcon, TextAlignLeftIcon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { WebAddress } from "@/components/web-address"
import { When } from "@/components/when"
import { DeploymentStatus, RunningDeployment } from "@/deployment-parts"
import { percentText, relativeTime } from "@/lib/format"
import { deploymentPath, textLink } from "@/lib/links"
import { findProblems, type Problem, rootDisk } from "@/lib/problems"
import { countServices, isDeploying, type ServiceRow, serviceRows } from "@/lib/services"
import { useDeployments, useProjects, useRefreshAfterDeploys, useSystemStatus } from "@/project-queries"
import { DeployAction, RestartAction } from "@/service-parts"

export function OverviewScreen() {
  const { projects, ...projectsQuery } = useProjects({ live: true })
  const deploymentsQuery = useDeployments()
  const { deployments, running } = deploymentsQuery
  const apps = projects.flatMap(({ services }) => services.filter((service) => service.service_type === "application"))
  const serviceQueries = useQueries({ queries: apps.map(({ id }) => ({ queryKey: queryKeys.service(id), queryFn: ({ signal }: { signal: AbortSignal }) => api.service(id, signal), refetchInterval: 15_000 })) })
  const rows = serviceRows(projects, serviceQueries.flatMap(({ data }) => data ?? []), deployments)

  const instanceIDs = rows.flatMap(({ instanceID }) => instanceID ?? [])
  const backupQueries = useQueries({ queries: instanceIDs.map((id) => ({ queryKey: ["database-backups", id], queryFn: ({ signal }: { signal: AbortSignal }) => api.databaseBackups(id, signal), refetchInterval: 60_000 })) })
  const host = useQuery({ queryKey: queryKeys.hostSnapshot, queryFn: ({ signal }) => api.hostSnapshot(signal), refetchInterval: 5_000 })
  const status = useSystemStatus()
  const setup = useQuery({ queryKey: queryKeys.onboarding, queryFn: ({ signal }) => api.onboarding(signal) })

  const problems = findProblems({
    rows,
    backups: new Map(instanceIDs.map((id, index) => [id, backupQueries[index].data?.backups ?? []])),
    sample: host.data?.sample,
    checks: status.data?.checks,
  })

  useRefreshAfterDeploys()

  const loading = projectsQuery.isPending || deploymentsQuery.isPending || serviceQueries.some((query) => query.isPending)
  const failed = projectsQuery.isError || serviceQueries.some((query) => query.isError)
  const retryServices = () => {
    projectsQuery.refetch()
    serviceQueries.forEach((query) => void query.refetch())
  }

  return (
    <Page>
      <PageHeader title="Overview" />
      {problems.map((problem) => <Alert key={problem.id} tone={problem.tone} title={problem.title} action={<ProblemAction action={problem.action} />}>{problem.detail}</Alert>)}
      {running.map((deployment) => <RunningDeployment key={deployment.id} deployment={deployment} />)}

      <Tray title="Services" aside={!loading && countServices(rows)}>
        {loading && !failed
          ? <LoadingRows label="Loading services" />
          : <>
              {rows.length > 0 && <DataTable label="Services" columns={serviceColumns} rows={rows} rowKey={(row) => row.key} />}
              {failed && <LoadError what={rows.length ? "every service" : "your services"} onRetry={retryServices} />}
              {!rows.length && !failed && <NoServices projectID={projects[0]?.application.id} />}
            </>}
      </Tray>

      <div className="grid gap-4 xl:grid-cols-2">
        <Tray title="Recent deployments" aside={<Link to="/deployments" className={textLink}>View all</Link>}>
          {deploymentsQuery.isPending
            ? <LoadingRows label="Loading deployments" rows={5} />
            : deploymentsQuery.isError && !deployments.length
              ? <LoadError what="recent deployments" onRetry={() => void deploymentsQuery.refetch()} />
              : deployments.length
                ? <DataTable label="Recent deployments" columns={deploymentColumns} rows={deployments.slice(0, 5)} rowKey={({ id }) => id} />
                : <EmptyState>No deployments yet. The last five show here.</EmptyState>}
        </Tray>
        <ServerTray sample={host.data?.sample} pending={host.isPending} failed={host.isError} onRetry={() => void host.refetch()} />
      </div>

      {setup.data && !setup.data.onboarding.bootstrap_complete && (
        <Tray title="Setup">
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-body">
            <p>Setup is not finished.</p>
            <Button asChild variant="outline"><Link to="/onboarding">Continue setup</Link></Button>
          </div>
        </Tray>
      )}
    </Page>
  )
}

function NoServices({ projectID }: { projectID?: string }) {
  return (
    <EmptyState action={<Button asChild><Link to={projectID ? `/projects/${projectID}/services/new` : "/projects/new"}><DeployIcon />Deploy your first app</Link></Button>}>
      Nothing runs here yet. Pick a GitHub repository, and HostForge builds it and puts it online.
    </EmptyState>
  )
}

function ProblemAction({ action }: { action: Problem["action"] }) {
  if ("restart" in action) return <RestartAction row={action.restart} trigger={<Button variant="outline"><ArrowClockwiseIcon />Restart</Button>} />
  return <Button asChild variant="outline"><Link to={action.href}>{action.label}</Link></Button>
}

const serviceColumns = [
  { label: "Service", render: (row: ServiceRow) => <Link to={row.href} className={`${textLink} md:whitespace-nowrap`}>{row.project} / {row.service}</Link> },
  { label: "Environment", render: (row: ServiceRow) => row.environment },
  { label: "Now", render: (row: ServiceRow) => <Status tone={row.status.tone}>{row.status.label}</Status> },
  { label: "Last deploy", render: (row: ServiceRow) => <LastDeploy row={row} /> },
  { label: "Address", render: (row: ServiceRow) => <Address row={row} />, mono: true },
  { label: "Actions", render: (row: ServiceRow) => <RowActions row={row} /> },
]

function LastDeploy({ row }: { row: ServiceRow }) {
  if (row.instanceID) return "None"
  if (!row.lastDeployment) return row.liveDeploymentID ? <Link to={`/deployments/${row.liveDeploymentID}`} className={textLink}>Open</Link> : "None yet"
  return (
    <Link to={deploymentPath(row.lastDeployment)} className={`${textLink} inline-flex items-center gap-2 whitespace-nowrap`}>
      <DeploymentStatus deployment={row.lastDeployment} />
      <span className="font-mono text-small font-normal text-muted-foreground"><When at={row.lastDeployment.created_at} /></span>
    </Link>
  )
}

function Address({ row }: { row: ServiceRow }) {
  if (row.url) return <WebAddress url={row.url} className="md:max-w-36 2xl:max-w-80" />
  return row.internalAddress ? <span title="Apps in the same environment use this address">{row.internalAddress}</span> : "None"
}

function RowActions({ row }: { row: ServiceRow }) {
  const place = `${row.service}, ${row.environment}`
  const restart = row.state === "stopped" ? "Start" : "Restart"

  return (
    <span className="flex justify-end md:-mx-3 md:-my-1.5 md:justify-start">
      <Button asChild variant="ghost" size="icon"><Link to={row.logsHref} title="Logs" aria-label={`Logs of ${place}`}><TextAlignLeftIcon /></Link></Button>
      {row.state !== "not deployed" && !row.needsDeploy && <RestartAction row={row} trigger={<Button variant="ghost" size="icon" title={restart} aria-label={`${restart} ${place}`}>{row.state === "stopped" ? <PlayIcon /> : <ArrowClockwiseIcon />}</Button>} />}
      {row.canDeploy && <DeployAction row={row} trigger={<Button variant="ghost" size="icon" title={isDeploying(row) ? "A deploy is running" : "Deploy"} aria-label={`Deploy ${place}`} />} />}
    </span>
  )
}

const deploymentColumns = [
  { label: "Service", render: (item: DeploymentDTO) => <Link to={deploymentPath(item)} className={textLink}>{item.application_name} / {item.service_name}</Link> },
  { label: "Environment", render: (item: DeploymentDTO) => item.environment_name },
  { label: "Result", render: (item: DeploymentDTO) => <DeploymentStatus deployment={item} /> },
  { label: "When", render: (item: DeploymentDTO) => <When at={item.created_at} />, mono: true },
]

const historyPoints = 60

// How to read each number from a sample of the server.
const serverUse = {
  CPU: (sample: HostSampleDTO) => sample.cpu_pct,
  Memory: (sample: HostSampleDTO) => sample.mem.used_pct,
  Disk: (sample: HostSampleDTO) => rootDisk(sample)?.used_pct ?? 0,
}
type ServerUse = keyof typeof serverUse

function ServerTray({ sample, pending, failed, onRetry }: { sample?: HostSampleDTO; pending: boolean; failed: boolean; onRetry: () => void }) {
  const history = useQuery({ queryKey: queryKeys.hostHistory(historyPoints), queryFn: ({ signal }) => api.hostHistory(historyPoints, signal), refetchInterval: 5_000 })
  const [shown, setShown] = useState<ServerUse>("CPU")
  const samples = history.data?.samples ?? []
  const use = samples.map(serverUse[shown])
  const names = (Object.keys(serverUse) as ServerUse[]).filter((name) => name !== "Disk" || (sample && rootDisk(sample)))

  return (
    <Tray title="Server" aside={samples.length > 1 && `${shown} history`}>
      {pending
        ? <LoadingRows label="Loading server use" rows={4} />
        : failed && !sample
          ? <LoadError what="server use" onRetry={onRetry} />
          : !sample
            ? <EmptyState>This server does not report its CPU, memory and disk use.</EmptyState>
            : (
              <div className="flex flex-col gap-4 p-3.5">
                <div role="group" aria-label="Show the history of" className="-m-1 grid grid-cols-3 gap-1">
                  {names.map((name) => <Meter key={name} label={name} percent={serverUse[name](sample)} selected={name === shown} onSelect={() => setShown(name)} />)}
                </div>
                {samples.length > 1 && (
                  <History
                    description={`${shown} use since ${relativeTime(samples[0].at)}. The highest was ${percentText(Math.max(...use))}.`}
                    points={samples.map(({ at }, index) => ({ label: new Date(at).toLocaleTimeString(), value: Number(use[index].toFixed(2)) }))}
                    max={100}
                    unit="%"
                    highlight={samples.length - 1}
                    axis={[relativeTime(samples[0].at), "now"]}
                  />
                )}
              </div>
            )}
    </Tray>
  )
}
