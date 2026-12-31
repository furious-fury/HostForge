import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, type ReactNode, useMemo, useState } from "react"
import { Link, useNavigate } from "react-router-dom"

import { api, queryKeys, type ScheduledJobDTO, type ScheduledJobInput, type ScheduledJobRunDTO } from "@/api"
import { Alert } from "@/components/alert"
import { AppSelect } from "@/components/app-select"
import { ConfirmationAction } from "@/components/confirmation-action"
import { DataTable } from "@/components/data-table"
import { Facts } from "@/components/facts"
import { Field } from "@/components/field"
import { PauseIcon, PlayIcon, PlusIcon } from "@/components/icons"
import { LogView } from "@/components/log-view"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { When } from "@/components/when"
import { type BackupTimes, readSchedule, writeSchedule } from "@/lib/backup-schedule"
import { logLines } from "@/lib/deployments"
import { errorText, timeUntil } from "@/lib/format"
import { jobPath, type ServicePlace, serviceTabPath, textLink } from "@/lib/links"
import { isRunningJob, jobProblem, jobTimes, runResult, runTime } from "@/lib/scheduled-jobs"
import { serviceRows } from "@/lib/services"
import { cn } from "@/lib/utils"
import { useProjects } from "@/project-queries"
import { SaveRow } from "@/save-row"
import { LabeledSelect, ScheduleFields, validTimes } from "@/schedule-fields"
import { ServicePage, type ServicePageData } from "@/service-page"
import { useToast } from "@/toast-provider"

const explain = (error: Error) => jobProblem(error.message) ?? errorText(error)

function useJobs({ serviceID, environmentID }: ServicePlace) {
  return useQuery({
    queryKey: queryKeys.appScheduledJobs(serviceID, environmentID),
    queryFn: ({ signal }) => api.appScheduledJobs(serviceID, environmentID, signal),
    refetchInterval: ({ state }) => state.data?.jobs.some(({ last_run }) => isRunningJob(last_run)) ? 2_000 : 15_000,
  })
}

/** The scheduled jobs of an app. docs/ui-revamp-plan.md, screen 31. */
export function JobsScreen({ place }: { place: ServicePlace }) {
  return <ServicePage place={place} tab="Jobs">{(data) => <Jobs {...data} />}</ServicePage>
}

function Jobs({ place, service, row }: ServicePageData) {
  const query = useJobs(place)
  if (service.runtime === "compose") return <Tray title="Scheduled jobs"><EmptyState>{jobProblem("scheduled_job_compose")}</EmptyState></Tray>
  if (!query.data) return <Tray title="Scheduled jobs">{query.isError ? <LoadError what="the jobs" onRetry={() => void query.refetch()} /> : <LoadingRows label="Loading the jobs" />}</Tray>

  const { jobs } = query.data
  const add = (variant?: "outline") => <Button asChild variant={variant}><Link to={jobPath(place, "new")}><PlusIcon />Add a job</Link></Button>
  if (!jobs.length) {
    return (
      <Tray title="Scheduled jobs">
        <EmptyState action={add()}>A job runs a command of this app at fixed times. Use it to send emails every morning, or to remove old data every night.</EmptyState>
      </Tray>
    )
  }
  return (
    <>
      {row.state === "stopped" && jobs.some(({ enabled }) => enabled) && <Alert tone="warning" title="The app is stopped, so its jobs wait">Start the app, and they run on time again. You can still run a job by hand.</Alert>}
      <Tray title="Scheduled jobs" aside={jobs.length}>
        <JobsTable jobs={jobs} stopped={() => row.state === "stopped"} />
        <div className="border-t p-3.5">{add("outline")}</div>
      </Tray>
    </>
  )
}

const placeOf = ({ application_id, environment_id, service_id }: ScheduledJobDTO): ServicePlace => ({ projectID: application_id, environmentID: environment_id, serviceID: service_id })

type JobsTableProps = {
  jobs: readonly ScheduledJobDTO[]
  /** The schedule of a stopped app waits. */
  stopped: (job: ScheduledJobDTO) => boolean
  /** For the jobs of more than one app. */
  showApp?: boolean
}

function JobsTable({ jobs, stopped, showApp = false }: JobsTableProps) {
  const app = { label: "App", render: (job: ScheduledJobDTO) => <><Link to={serviceTabPath(placeOf(job), "jobs")} className={textLink}>{job.service_name}</Link><span className="block text-small">{job.application_name}, {job.environment_name}</span></> }
  return (
    <DataTable
      label="Scheduled jobs"
      rows={jobs}
      rowKey={({ id }) => id}
      columns={[
        { label: "Name", render: (job: ScheduledJobDTO) => <><Link to={jobPath(placeOf(job), job.id)} className={textLink}>{job.name}</Link><span className="block font-mono text-small font-normal wrap-anywhere text-muted-foreground">{job.command}</span></> },
        ...(showApp ? [app] : []),
        { label: "Runs", render: (job: ScheduledJobDTO) => jobTimes(job) },
        { label: "Next run", mono: true, render: (job: ScheduledJobDTO) => job.enabled && stopped(job) ? "App is stopped" : job.enabled ? <time dateTime={job.next_run_at} title={new Date(job.next_run_at).toLocaleString()} className="whitespace-nowrap">{timeUntil(job.next_run_at)}</time> : "Off" },
        { label: "Last run", render: ({ last_run: run }: ScheduledJobDTO) => run ? <span className="flex flex-wrap items-center gap-x-2 gap-y-1 max-md:justify-end"><Result run={run} /><span className="font-mono text-small"><When at={run.created_at} /></span></span> : "None yet" },
        { label: "On", render: (job: ScheduledJobDTO) => <OnSwitch job={job} /> },
        { label: "Actions", render: (job: ScheduledJobDTO) => <span className="flex justify-end md:-mx-3 md:-my-1.5 md:justify-start"><RunNow job={job} variant="ghost" className="px-3" /></span> },
      ]}
    />
  )
}

function Result({ run }: { run: ScheduledJobRunDTO }) {
  const { tone, label } = runResult(run)
  return <Status tone={tone}>{label}</Status>
}

const inputOf = ({ name, command, schedule, timezone, timeout_minutes, enabled }: ScheduledJobDTO): ScheduledJobInput => ({ name, command, schedule, timezone, timeout_minutes, enabled })

function OnSwitch({ job }: { job: ScheduledJobDTO }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (enabled: boolean) => api.updateScheduledJob(job.id, { ...inputOf(job), enabled }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.scheduledJobs }),
    onError: (error) => toast(`Could not change ${job.name}. ${explain(error)}`, { tone: "error", duration: 8000 }),
  })
  return <Switch aria-label={`Run ${job.name} on its schedule`} checked={save.isPending ? save.variables : job.enabled} disabled={save.isPending} onCheckedChange={(enabled) => save.mutate(enabled)} />
}

type RunNowProps = { job: ScheduledJobDTO; variant?: "ghost" | "outline"; className?: string; onStarted?: () => void }

function RunNow({ job, variant = "outline", className, onStarted }: RunNowProps) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const run = useMutation({
    mutationFn: () => api.runScheduledJob(job.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.scheduledJobs })
      onStarted?.()
    },
    onError: (error) => toast(`Could not start ${job.name}. ${explain(error)}`, { tone: "error", duration: 8000 }),
  })
  return <Button variant={variant} busy={run.isPending} disabled={isRunningJob(job.last_run)} onClick={() => run.mutate()} aria-label={`Run now: ${job.name}`} className={className}>{variant !== "ghost" && <PlayIcon />}Run now</Button>
}

/** One job: its result, the output of its runs, and its settings. */
export function JobScreen({ place, jobID }: { place: ServicePlace; jobID: string }) {
  return <ServicePage place={place} tab="Jobs">{(data) => <Job {...data} jobID={jobID} />}</ServicePage>
}

function Job({ place, jobID, row }: ServicePageData & { jobID: string }) {
  const jobs = useJobs(place)
  const [picked, setPicked] = useState<string>()
  const job = jobs.data?.jobs.find(({ id }) => id === jobID)
  const working = isRunningJob(job?.last_run)
  const runsQuery = useQuery({
    queryKey: queryKeys.scheduledJobRuns(jobID),
    queryFn: ({ signal }) => api.scheduledJobRuns(jobID, signal),
    enabled: Boolean(job),
    refetchInterval: ({ state }) => working || state.data?.runs.some(isRunningJob) ? 2_000 : 15_000,
  })
  if (!jobs.data) return <Tray title="Job">{jobs.isError ? <LoadError what="this job" onRetry={() => void jobs.refetch()} /> : <LoadingRows label="Loading the job" />}</Tray>
  if (!job) return <Tray title="Job"><EmptyState action={<Button asChild variant="outline"><Link to={serviceTabPath(place, "jobs")}>Open jobs</Link></Button>}>This job does not exist any more.</EmptyState></Tray>

  const runs = runsQuery.data?.runs ?? []
  const run = runs.find(({ id }) => id === picked) ?? runs[0]
  const stopped = row.state === "stopped"
  return (
    <>
      <Tray title={job.name} aside={<span className="wrap-anywhere">{job.command}</span>}>
        <Facts
          items={[
            { label: "Runs", value: jobTimes(job) },
            { label: "Next run", value: !job.enabled ? "Off" : stopped ? "Waits for the app to start" : new Date(job.next_run_at).toLocaleString() },
            { label: "Last run", value: job.last_run ? <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><Result run={job.last_run} /><span className="font-mono text-small text-muted-foreground"><When at={job.last_run.created_at} /></span></span> : "None yet" },
          ]}
        />
        <div className="flex flex-wrap items-center gap-3 border-t p-3.5">
          {working ? <StopRun key={job.last_run!.id} job={job} /> : <RunNow job={job} onStarted={() => setPicked(undefined)} />}
          <p className="text-small text-muted-foreground">{working ? "It runs now." : "It runs in its own copy of the live version, with the same variables and storage."}</p>
        </div>
      </Tray>
      {runsQuery.isError && !runsQuery.data
        ? <Tray title="Runs"><LoadError what="the runs" onRetry={() => void runsQuery.refetch()} /></Tray>
        : !run
          ? <Tray title="Runs">{runsQuery.isPending ? <LoadingRows label="Loading the runs" /> : <EmptyState>No run yet. The output of each run shows here.</EmptyState>}</Tray>
          : (
            <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(20rem,1fr)] xl:items-start">
              <Output key={run.id} job={job} run={run} />
              <Runs runs={runs} shown={run.id} onPick={setPicked} />
            </div>
          )}
      <JobForm key={job.id} place={place} saved={job} />
    </>
  )
}

function StopRun({ job }: { job: ScheduledJobDTO }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const stop = useMutation({
    mutationFn: () => api.stopScheduledJobRun(job.last_run!.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.scheduledJobs }),
    onError: (error) => toast(`Could not stop ${job.name}. ${explain(error)}`, { tone: "error", duration: 8000 }),
  })
  return <Button variant="outline" busy={stop.isPending || stop.isSuccess} onClick={() => stop.mutate()}><PauseIcon />Stop this run</Button>
}

function Output({ job, run: listed }: { job: ScheduledJobDTO; run: ScheduledJobRunDTO }) {
  const query = useQuery({
    queryKey: queryKeys.scheduledJobLog(listed.id),
    queryFn: ({ signal }) => api.scheduledJobLog(listed.id, signal),
    // The answer with the result has the whole output.
    refetchInterval: ({ state }) => isRunningJob(state.data?.run ?? listed) ? 2_000 : false,
  })
  const run = query.data?.run ?? listed
  const running = isRunningJob(run)
  const lines = useMemo(() => logLines(query.data?.log ?? ""), [query.data?.log])
  return (
    <Tray title="Output" aside={<span role="status">{running ? "Live" : <When at={run.created_at} />}</span>}>
      {run.status === "failed" && <p className="border-b px-3.5 py-2.5 text-body text-bad">{jobProblem(run.error_code, run.exit_code) ?? "This run failed. The log of HostForge says why."}</p>}
      {query.isError && !query.data
        ? <LoadError what="the output" onRetry={() => void query.refetch()} />
        : query.isPending
          ? <LoadingRows label="Loading the output" rows={5} />
          : (
            <LogView
              label="job output"
              lines={lines}
              fileName={`${job.name.replace(/[^\p{L}\p{N}]+/gu, "-")}-${run.id.slice(0, 8)}.log`}
              empty={running ? "The first lines show here when the command writes them." : "This run wrote no output."}
            />
          )}
    </Tray>
  )
}

function Runs({ runs, shown, onPick }: { runs: readonly ScheduledJobRunDTO[]; shown: string; onPick: (id: string) => void }) {
  return (
    <Tray title="Runs" aside={`last ${runs.length}`}>
      <ul className="max-h-[min(39.5rem,76svh)] divide-y overflow-y-auto">
        {runs.map((run) => (
          <li key={run.id}>
            <button type="button" aria-pressed={run.id === shown} onClick={() => onPick(run.id)} className={cn("focus-ring flex min-h-14 w-full items-center gap-3 border-l-3 border-transparent py-2 pr-3.5 pl-[11px] text-left -outline-offset-2! hover:bg-tray", run.id === shown && "border-accent-mark bg-tray")}>
              <Result run={run} />
              <span className="min-w-0 flex-1 text-small text-muted-foreground">{run.trigger_kind === "manual" ? "By hand" : "Schedule"}</span>
              <span className="text-right font-mono text-small text-muted-foreground"><span className="block text-foreground"><When at={run.created_at} /></span>{runTime(run) ?? "Not started"}</span>
            </button>
          </li>
        ))}
      </ul>
    </Tray>
  )
}

/** The scheduled jobs of every app. docs/ui-revamp-plan.md, screen 32. */
export function AllJobsScreen() {
  const query = useQuery({
    queryKey: queryKeys.scheduledJobs,
    queryFn: ({ signal }) => api.scheduledJobs(signal),
    refetchInterval: ({ state }) => state.data?.jobs.some(({ last_run }) => isRunningJob(last_run)) ? 2_000 : 15_000,
  })
  const { projects } = useProjects()
  const [text, setText] = useState("")

  const stopped = new Set(serviceRows(projects, [], []).filter(({ state }) => state === "stopped").map(({ key }) => key))
  const all = query.data?.jobs ?? []
  const words = text.trim().toLowerCase()
  const shown = all.filter((job) => `${job.name} ${job.command} ${job.service_name} ${job.application_name} ${job.environment_name}`.toLowerCase().includes(words))
  const add = <Button asChild><Link to="/jobs/new"><PlusIcon />Add a job</Link></Button>
  return (
    <Page>
      <PageHeader title="Jobs" actions={all.length > 0 && add} />
      <Tray title="Scheduled jobs" aside={all.length > 0 && (shown.length === all.length ? all.length : `${shown.length} of ${all.length}`)}>
        {all.length > 0 && (
          <div className="border-b p-2">
            <Input type="search" aria-label="Search jobs" placeholder="Search" value={text} onChange={(event) => setText(event.target.value)} className="min-w-0 md:max-w-96" />
          </div>
        )}
        {query.isPending
          ? <LoadingRows label="Loading the jobs" />
          : !query.data
            ? <LoadError what="the jobs" onRetry={() => void query.refetch()} />
            : shown.length
              ? <JobsTable showApp jobs={shown} stopped={(job) => stopped.has(`${job.service_id}/${job.environment_id}`)} />
              : all.length
                ? <EmptyState action={<Button variant="outline" onClick={() => setText("")}>Show all jobs</Button>}>No job matches.</EmptyState>
                : <EmptyState action={add}>No jobs yet. A job runs a command of an app at fixed times, such as sending emails every morning or removing old data every night.</EmptyState>}
      </Tray>
    </Page>
  )
}

/** Without a place, you choose the app first. */
export function AddJobScreen({ place }: { place?: ServicePlace }) {
  return (
    <Page narrow>
      <PageHeader title="Add a job" />
      {place ? <JobForm place={place} /> : <ChooseApp />}
    </Page>
  )
}

function ChooseApp() {
  const { projects, isPending, isError, refetch } = useProjects()
  const [chosen, setChosen] = useState("")
  if (isPending || isError) return <Tray title="Job">{isError ? <LoadError what="your apps" onRetry={refetch} /> : <LoadingRows label="Loading your apps" />}</Tray>

  const compose = new Set(projects.flatMap(({ services }) => services.filter(({ runtime }) => runtime === "compose").map(({ id }) => id)))
  const apps = serviceRows(projects, [], []).filter(({ instanceID, serviceID }) => !instanceID && !compose.has(serviceID))
  if (!apps.length) return <Tray title="Job"><EmptyState action={<Button asChild variant="outline"><Link to="/projects">Open projects</Link></Button>}>A job belongs to an app, and there is no app yet that can have one.</EmptyState></Tray>

  const app = apps.find(({ key }) => key === chosen) ?? (apps.length === 1 ? apps[0] : undefined)
  return (
    <JobForm place={app}>
      <LabeledSelect label="App">
        <AppSelect searchable aria-label="App" value={app?.key ?? ""} onValueChange={setChosen} options={apps.map(({ key, service, project, environment }) => ({ value: key, label: `${service}, ${project}, ${environment}` }))} placeholder="Choose an app" searchPlaceholder="Find an app" emptyMessage="No app has this name." className="w-full" />
      </LabeledSelect>
    </JobForm>
  )
}

type Draft = { name: string; command: string; times: BackupTimes; timezone: string; minutes: string; enabled: boolean }

const newJob = (): ScheduledJobInput => ({ name: "", command: "", schedule: "0 2 * * *", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", timeout_minutes: 60, enabled: true })

type JobFormProps = {
  /** Undefined until an app is chosen. */
  place?: ServicePlace
  saved?: ScheduledJobDTO
  /** The first field, when there is an app to choose. */
  children?: ReactNode
}

function JobForm({ place, saved, children }: JobFormProps) {
  const navigate = useNavigate()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [start] = useState(newJob)
  const [changes, setChanges] = useState<Partial<Draft>>({})
  const current = saved ? inputOf(saved) : start
  const draft: Draft = { name: current.name, command: current.command, times: readSchedule(current.schedule), timezone: current.timezone, minutes: String(current.timeout_minutes), enabled: current.enabled, ...changes }
  const set = (change: Partial<Draft>) => { setChanges({ ...changes, ...change }); save.reset() }
  const minutes = Number(draft.minutes)
  const minutesError = Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440 ? undefined : "Use a number from 1 to 1440."
  const input: ScheduledJobInput = { name: draft.name.trim(), command: draft.command.trim(), schedule: writeSchedule(draft.times), timezone: draft.timezone, timeout_minutes: minutes, enabled: draft.enabled }
  const valid = Boolean(place && input.name && input.command) && !minutesError && validTimes(draft.times)
  const changed = (Object.keys(input) as Array<keyof ScheduledJobInput>).some((key) => input[key] !== current[key])
  const save = useMutation({
    mutationFn: () => saved ? api.updateScheduledJob(saved.id, input) : api.createScheduledJob(place!.serviceID, place!.environmentID, input),
    onSuccess: async ({ job }) => {
      toast(saved ? "Job saved." : `${job.name} added.`)
      await queryClient.invalidateQueries({ queryKey: queryKeys.scheduledJobs })
      if (saved) setChanges({})
      else navigate(jobPath(placeOf(job), job.id), { replace: true })
    },
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (valid && !save.isPending) save.mutate()
  }

  return (
    <Tray title={saved ? "Settings" : "Job"}>
      <form onSubmit={submit}>
        <div className="grid items-start gap-4 p-3.5 md:grid-cols-2">
          {children && <div className="md:col-span-2">{children}</div>}
          <Field label="Name">{(control) => <Input {...control} value={draft.name} maxLength={60} onChange={(event) => set({ name: event.target.value })} placeholder="Nightly cleanup" autoComplete="off" />}</Field>
          <Field label="Time limit (minutes)" hint="HostForge stops a run that takes longer." error={minutesError}>{(control) => <Input {...control} inputMode="numeric" value={draft.minutes} onChange={(event) => set({ minutes: event.target.value })} className="font-mono" />}</Field>
          <div className="md:col-span-2">
            <Field label="Command" hint="It runs in the folder of the app, like the start command.">{(control) => <Input {...control} value={draft.command} maxLength={2000} onChange={(event) => set({ command: event.target.value })} placeholder="npm run cleanup" autoCapitalize="none" autoComplete="off" spellCheck={false} className="font-mono" />}</Field>
          </div>
          <ScheduleFields often times={draft.times} timezone={draft.timezone} onTimes={(times) => set({ times })} onTimezone={(timezone) => set({ timezone })} />
          <Field label="Run on this schedule" hint={draft.enabled ? undefined : "The job runs only when you start it."}>{(control) => <Switch {...control} checked={draft.enabled} onCheckedChange={(enabled) => set({ enabled })} />}</Field>
        </div>
        {saved
          ? <SaveRow busy={save.isPending} changed={changed} valid={valid} error={save.error && explain(save.error)} onReset={() => { save.reset(); setChanges({}) }}><DeleteJob job={saved} /></SaveRow>
          : (
            <div className="flex flex-wrap items-center gap-2 border-t p-3.5">
              <Button type="submit" busy={save.isPending} disabled={!valid}>Add job</Button>
              <Button asChild variant="quiet"><Link to={children || !place ? "/jobs" : serviceTabPath(place, "jobs")}>Cancel</Link></Button>
              {save.error && <p role="alert" className="w-full text-body text-bad">Not added. {explain(save.error)}</p>}
            </div>
          )}
      </form>
    </Tray>
  )
}

function DeleteJob({ job }: { job: ScheduledJobDTO }) {
  const navigate = useNavigate()
  const toast = useToast()
  const queryClient = useQueryClient()
  const remove = useMutation({
    mutationFn: () => api.deleteScheduledJob(job.id),
    onSuccess: async () => {
      toast(`${job.name} deleted.`)
      navigate(serviceTabPath(placeOf(job), "jobs"), { replace: true })
      await queryClient.invalidateQueries({ queryKey: queryKeys.scheduledJobs })
    },
    onError: (error) => toast(`Could not delete ${job.name}. ${explain(error)}`, { tone: "error", duration: 8000 }),
  })
  return (
    <ConfirmationAction
      destructive
      title={`Delete ${job.name}?`}
      description="The job does not run any more. The output of its old runs goes away too."
      confirmLabel="Delete"
      onConfirm={() => remove.mutate()}
      trigger={<Button type="button" variant="outline" busy={remove.isPending} disabled={isRunningJob(job.last_run)}>Delete job</Button>}
    />
  )
}
