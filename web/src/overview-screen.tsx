import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ReactElement, useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"

import { api, type DeploymentDTO, type HostSampleDTO, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { History, Meter } from "@/components/blocks"
import { ConfirmationAction } from "@/components/confirmation-action"
import { DataTable } from "@/components/data-table"
import { ArrowClockwiseIcon, ArrowSquareOutIcon, DeployIcon, PlayIcon, TextAlignLeftIcon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Steps } from "@/components/steps"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { deploymentResult, runningSteps } from "@/lib/deployments"
import { elapsedTime, errorText, percentText, relativeTime } from "@/lib/format"
import { findProblems, type Problem, rootDisk } from "@/lib/problems"
import { countServices, isDeploying, type ServiceRow, serviceRows } from "@/lib/services"
import { useDeployments, useProjects, useSystemStatus } from "@/project-queries"
import { useToast } from "@/toast-provider"

const textLink = "focus-ring rounded-control font-semibold text-foreground hover:underline"

export function OverviewScreen() {
  const queryClient = useQueryClient()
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

  // When a deploy ends, its service changes too.
  const runningIDs = running.map(({ id }) => id).join()
  const lastRunningIDs = useRef(runningIDs)
  useEffect(() => {
    if (lastRunningIDs.current && lastRunningIDs.current !== runningIDs) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.applications })
      void queryClient.invalidateQueries({ queryKey: ["services"] })
    }
    lastRunningIDs.current = runningIDs
  }, [queryClient, runningIDs])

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

function RunningDeployment({ deployment }: { deployment: DeploymentDTO }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const records = useQuery({ queryKey: [...queryKeys.deployment(deployment.id), "steps"], queryFn: ({ signal }) => api.deploymentSteps(deployment.id, signal), refetchInterval: 2_000 })
  const steps = runningSteps(deployment, records.data?.steps ?? [])
  const current = steps.findIndex(({ state }) => state === "running")

  return (
    <Tray running title={`Deploying ${deployment.application_name} / ${deployment.service_name}`} aside={current < 0 ? "Waiting to start" : `Step ${current + 1} of ${steps.length}`}>
      <div className="flex flex-col gap-1 px-3.5 pt-3.5 pb-1">
        <Steps steps={steps} />
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <p className="text-small text-muted-foreground">{deployment.environment_name}, <span className="font-mono">{elapsedTime(now - Date.parse(deployment.created_at))}</span></p>
          <Link to={`/deployments/${deployment.id}`} className={`${textLink} flex min-h-11 items-center text-body`}>Open the log</Link>
        </div>
      </div>
    </Tray>
  )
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
  const { tone, label } = deploymentResult(row.lastDeployment)
  return (
    <Link to={`/deployments/${row.lastDeployment.id}`} title={new Date(row.lastDeployment.created_at).toLocaleString()} className={`${textLink} inline-flex items-center gap-2 whitespace-nowrap`}>
      <Status tone={tone}>{label}</Status>
      <span className="font-mono text-small font-normal text-muted-foreground">{relativeTime(row.lastDeployment.created_at)}</span>
    </Link>
  )
}

function Address({ row }: { row: ServiceRow }) {
  if (!row.url) return row.internalAddress ? <span title="Apps in the same environment use this address">{row.internalAddress}</span> : "None"
  const { host } = new URL(row.url)
  return (
    <a href={row.url} target="_blank" rel="noreferrer" className="focus-ring inline-flex items-center gap-1.5 rounded-control text-foreground hover:underline max-md:min-h-11">
      <span title={host} className="md:max-w-36 md:truncate 2xl:max-w-80">{host}</span>
      <ArrowSquareOutIcon size={14} aria-label="Opens in a new tab" />
    </a>
  )
}

function useRefreshServices() {
  const queryClient = useQueryClient()
  return () => Promise.all([queryKeys.applications, ["services"], ["deployments"]].map((queryKey) => queryClient.invalidateQueries({ queryKey })))
}

function RowActions({ row }: { row: ServiceRow }) {
  const toast = useToast()
  const refresh = useRefreshServices()
  const place = `${row.service}, ${row.environment}`
  const deploy = useMutation({
    mutationFn: () => api.deploy(row.serviceID, row.environmentID),
    onSuccess: refresh,
    onError: (error) => toast(`Could not deploy ${place}. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })

  return (
    <span className="flex justify-end md:-mx-3 md:-my-1.5 md:justify-start">
      <Button asChild variant="ghost" size="icon"><Link to={row.logsHref} title="Logs" aria-label={`Logs of ${place}`}><TextAlignLeftIcon /></Link></Button>
      {row.state !== "not deployed" && !row.needsDeploy && <RestartAction row={row} trigger={<Button variant="ghost" size="icon" title={row.state === "stopped" ? "Start" : "Restart"} aria-label={`${row.state === "stopped" ? "Start" : "Restart"} ${place}`}>{row.state === "stopped" ? <PlayIcon /> : <ArrowClockwiseIcon />}</Button>} />}
      {row.canDeploy && <Button variant="ghost" size="icon" title={isDeploying(row) ? "A deploy is running" : "Deploy"} aria-label={`Deploy ${place}`} disabled={isDeploying(row)} busy={deploy.isPending} onClick={() => deploy.mutate()}>{!deploy.isPending && <DeployIcon />}</Button>}
    </span>
  )
}

/** Start runs at once. Restart asks first, because requests can fail while it runs. */
function RestartAction({ row, trigger }: { row: ServiceRow; trigger: ReactElement<React.ComponentProps<typeof Button>> }) {
  const toast = useToast()
  const refresh = useRefreshServices()
  const start = row.state === "stopped"
  const place = `${row.service}, ${row.environment}`
  const action = useMutation<unknown, Error>({
    mutationFn: () => row.instanceID ? api.databaseRuntimeAction(row.instanceID, start ? "start" : "restart") : api.restartService(row.serviceID, row.environmentID),
    // A database answers before the work is done. Its row shows the rest.
    onSuccess: async () => { toast(`${place}: ${start ? "start" : "restart"} ${row.instanceID ? "requested" : "done"}.`); await refresh() },
    onError: (error) => toast(`Could not ${start ? "start" : "restart"} ${place}. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })
  const button = <trigger.type {...trigger.props} busy={action.isPending} />

  if (start) return <trigger.type {...trigger.props} busy={action.isPending} onClick={() => action.mutate()} />
  return (
    <ConfirmationAction
      trigger={button}
      title={`Restart ${row.service} in ${row.environment}?`}
      description={row.instanceID ? "Apps lose their connection to this database until it is back." : "Requests can fail until the app is back."}
      confirmLabel="Restart"
      onConfirm={() => action.mutate()}
    />
  )
}

const deploymentColumns = [
  { label: "Service", render: (item: DeploymentDTO) => <Link to={`/deployments/${item.id}`} className={textLink}>{item.application_name} / {item.service_name}</Link> },
  { label: "Environment", render: (item: DeploymentDTO) => item.environment_name },
  { label: "Result", render: (item: DeploymentDTO) => { const { tone, label } = deploymentResult(item); return <Status tone={tone}>{label}</Status> } },
  { label: "When", render: (item: DeploymentDTO) => <time dateTime={item.created_at} title={new Date(item.created_at).toLocaleString()}>{relativeTime(item.created_at)}</time>, mono: true },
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
