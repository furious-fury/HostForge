import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { Link } from "react-router-dom"

import { api, type DeploymentDTO, type HostSampleDTO, type OnboardingDTO, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { History, Meter } from "@/components/blocks"
import { DataTable } from "@/components/data-table"
import { ArrowClockwiseIcon, DeployIcon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { When } from "@/components/when"
import { DeploymentStatus, RunningDeployment } from "@/deployment-parts"
import { useAccess } from "@/github-account"
import { errorText, percentText, relativeTime } from "@/lib/format"
import { deploymentPath, textLink } from "@/lib/links"
import { knownName, welcome } from "@/lib/owner-name"
import { findProblems, type Problem, rootDisk } from "@/lib/problems"
import { recentServices, type ServiceRow } from "@/lib/services"
import { hasRepositories, setupSteps } from "@/lib/setup"
import { OverviewTotals } from "@/overview-totals"
import { useRefreshAfterDeploys, useServiceRows, useSystemStatus } from "@/project-queries"
import { LastDeploy, RestartAction, RowActions, ServiceAddress } from "@/service-parts"
import { useToast } from "@/toast-provider"

export function OverviewScreen() {
  const { projects, rows, deploymentsQuery, isPending: loading, isError: failed, refetch: retryServices } = useServiceRows()
  const { deployments, running } = deploymentsQuery

  const instanceIDs = rows.flatMap(({ instanceID }) => instanceID ?? [])
  const backupQueries = useQueries({ queries: instanceIDs.map((id) => ({ queryKey: ["database-backups", id], queryFn: ({ signal }: { signal: AbortSignal }) => api.databaseBackups(id, signal), refetchInterval: 60_000 })) })
  const files = useQuery({ queryKey: queryKeys.fileBackups, queryFn: ({ signal }) => api.fileBackups(signal), refetchInterval: 60_000 })
  const jobs = useQuery({ queryKey: queryKeys.scheduledJobs, queryFn: ({ signal }) => api.scheduledJobs(signal), refetchInterval: 60_000 })
  const host = useQuery({ queryKey: queryKeys.hostSnapshot, queryFn: ({ signal }) => api.hostSnapshot(signal), refetchInterval: 5_000 })
  const status = useSystemStatus()
  const setup = useQuery({ queryKey: queryKeys.onboarding, queryFn: ({ signal }) => api.onboarding(signal) }).data?.onboarding
  const name = useAccess().data?.name ?? knownName()
  const settingUp = Boolean(setup && !setup.finished)

  const problems = findProblems({
    rows,
    backups: new Map(instanceIDs.map((id, index) => [id, backupQueries[index].data?.backups ?? []])),
    files: files.data?.apps,
    jobs: jobs.data?.jobs,
    sample: host.data?.sample,
    checks: status.data?.checks,
  })

  useRefreshAfterDeploys()

  return (
    <Page>
      <PageHeader title={welcome(name) || "Overview"} />
      {(loading || failed || rows.length > 0) && <OverviewTotals projects={projects} rows={rows} deployments={deployments} ready={!loading && !failed} />}
      {problems.map((problem) => <Alert key={problem.id} tone={problem.tone} title={problem.title} action={<ProblemAction action={problem.action} />}>{problem.detail}</Alert>)}
      {running.map((deployment) => <RunningDeployment key={deployment.id} deployment={deployment} />)}

      {setup && settingUp && <SetupLine setup={setup} />}
      {setup?.finished && <OwnerLine />}

      <Tray title="Recent services" aside={rows.length > 0 && <Link to="/projects" className={textLink}>View all</Link>}>
        {loading && !failed
          ? <LoadingRows label="Loading services" />
          : <>
              {rows.length > 0 && <DataTable label="Recent services" columns={serviceColumns} rows={recentServices(rows, 5)} rowKey={(row) => row.key} />}
              {failed && <LoadError what={rows.length ? "every service" : "your services"} onRetry={retryServices} />}
              {!rows.length && !failed && (settingUp ? <EmptyState>Nothing runs here yet. Your first app shows here.</EmptyState> : <NoServices projectID={projects[0]?.application.id} />)}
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
    </Page>
  )
}

/** One line until the first app is live, or until you end the setup. */
function SetupLine({ setup }: { setup: OnboardingDTO }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const accounts = useQuery({ queryKey: queryKeys.githubInstallations, queryFn: ({ signal }) => api.githubInstallations(signal) })
  const end = useMutation({
    mutationFn: api.finishSetup,
    onSuccess: () => { toast("Setup ended. The same choices are in Settings."); return queryClient.invalidateQueries({ queryKey: queryKeys.onboarding }) },
    onError: (error) => toast(`Could not end the setup. ${errorText(error)}`, { tone: "error" }),
  })
  const steps = setupSteps(setup, hasRepositories(accounts.data?.installations))
  return (
    <Tray title="Setup" aside={`${steps.filter(({ done }) => done).length} of ${steps.length} done`}>
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-body">
        <p>Next: {steps.find(({ done }) => !done)?.next}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="quiet" busy={end.isPending} onClick={() => end.mutate()}>End setup</Button>
          <Button asChild><Link to="/setup">Continue</Link></Button>
        </div>
      </div>
    </Tray>
  )
}

const laterKey = "hostforge-sign-in-later"

/** For a server from before the password and the sign-in with GitHub. */
function OwnerLine() {
  const access = useAccess()
  const [later, setLater] = useState(() => window.localStorage.getItem(laterKey) === "1")
  if (later || !access.data || access.data.account || access.data.password_set_at) return null
  return (
    <Tray title="New: a better sign-in">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-body">
        <p>Use a password or your GitHub account instead of the admin secret.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="quiet" onClick={() => { window.localStorage.setItem(laterKey, "1"); setLater(true) }}>Not now</Button>
          <Button asChild variant="outline"><Link to="/settings/access">Set it up</Link></Button>
        </div>
      </div>
    </Tray>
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
  { label: "Address", render: (row: ServiceRow) => <ServiceAddress row={row} />, mono: true },
  { label: "Actions", render: (row: ServiceRow) => <RowActions row={row} /> },
]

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
  // After a restart there are few samples. The empty columns before them keep the chart at its full width.
  const first = Date.parse(samples[0]?.at)
  const step = (Date.parse(samples.at(-1)?.at ?? "") - first) / (samples.length - 1)
  const waiting = Math.max(0, historyPoints - samples.length)
  const time = (index: number) => new Date(first + (index - waiting) * step)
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
                    points={[
                      ...Array.from({ length: waiting }, (_, index) => ({ label: time(index).toLocaleTimeString() })),
                      ...samples.map(({ at }, index) => ({ label: new Date(at).toLocaleTimeString(), value: Number(use[index].toFixed(2)) })),
                    ]}
                    max={100}
                    unit="%"
                    highlight={waiting + samples.length - 1}
                    axis={[relativeTime(time(0).toISOString()), "now"]}
                  />
                )}
              </div>
            )}
    </Tray>
  )
}
