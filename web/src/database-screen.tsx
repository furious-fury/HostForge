import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useMemo, useRef } from "react"
import { Link, useLocation } from "react-router-dom"

import { api, type DatabaseInstanceDTO } from "@/api"
import { Alert } from "@/components/alert"
import { Meter } from "@/components/blocks"
import { ConfirmationAction } from "@/components/confirmation-action"
import { CopyButton } from "@/components/copy-button"
import { Facts } from "@/components/facts"
import { ArrowClockwiseIcon } from "@/components/icons"
import { LogView } from "@/components/log-view"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { DatabasePage, type DatabasePageData } from "@/database-page"
import { OutsideAccess } from "@/database-outside-access"
import { databaseJobTitle, engineName, hiddenURL } from "@/lib/databases"
import { logLines } from "@/lib/deployments"
import { errorText, formatMemory, formatSize, knownTime, percentText } from "@/lib/format"
import { databaseTabPath, type ServicePlace } from "@/lib/links"
import { findProblems } from "@/lib/problems"
import { useRefreshServices } from "@/project-queries"
import { formatRuntimeLogLine } from "@/runtime-log-format"
import { SecretURL } from "@/secret-url"
import { RestartAction } from "@/service-parts"
import { useToast } from "@/toast-provider"

/** docs/ui-revamp-plan.md, screen 20. */
export function DatabaseScreen({ place }: { place: ServicePlace }) {
  return <DatabasePage place={place} tab="Overview">{(data) => <Overview key={data.instance.id} {...data} />}</DatabasePage>
}

function Overview(data: DatabasePageData) {
  const { place, row, instance, engine, jobs, job } = data
  const lastJob = jobs.find(({ operation_type }) => operation_type !== "delete")
  // A failed delete has its own message, which also covers its last backup.
  const lastDelete = jobs.find(({ operation_type }) => operation_type === "delete")
  const jobFailed = lastJob?.status === "failed" && !(lastDelete && Date.parse(lastDelete.created_at) >= Date.parse(lastJob.created_at))
  const hasContainer = Boolean(instance.docker_container_id)
  return (
    <>
      {!job && lastJob && jobFailed && (
        <Alert title={`${databaseJobTitle(lastJob)} failed`}>
          {lastJob.error_message || (lastJob.error_code ? errorText(new Error(lastJob.error_code)) : "The server gave no reason.")}{hasContainer && " The log below can say more."}
        </Alert>
      )}
      {!job && !jobFailed && findProblems({ rows: [row], backups: new Map() }).map(({ id, tone, title, detail }) => (
        <Alert key={id} tone={tone} title={title} action={hasContainer && <RestartAction row={row} trigger={<Button variant="outline"><ArrowClockwiseIcon />Restart</Button>} />}>{detail}</Alert>
      ))}
      {hasContainer && !job && <Update place={place} instance={instance} engine={engine} />}
      <Connect {...data} />
      {engine === "postgresql" && hasContainer && <OutsideAccess instanceID={instance.id} running={row.state === "running"} />}
      <UseNow instance={instance} running={row.state === "running"} />
      <DatabaseLog data={data} />
    </>
  )
}

const notReady: Record<string, (hours: number) => string> = {
  recent_backup_required: (hours) => `Make a backup first. The newest good one must not be older than ${hours} hours.`,
  database_not_healthy: () => "The database must run and be healthy first.",
}

/** Only for a tested patch version. The version of the engine stays the same. */
function Update({ place, instance, engine }: { place: ServicePlace; instance: DatabaseInstanceDTO; engine: string }) {
  const toast = useToast()
  const refresh = useRefreshServices()
  const queryClient = useQueryClient()
  const queryKey = ["database-upgrade", instance.id]
  const { data } = useQuery({ queryKey, queryFn: ({ signal }) => api.databaseUpgradePreflight(instance.id, signal), refetchInterval: 30_000 })
  const update = useMutation({
    mutationFn: () => api.upgradeDatabaseInstance(instance.id),
    onSuccess: async () => { await Promise.all([queryClient.invalidateQueries({ queryKey }), refresh()]) },
    onError: (error) => toast(`Could not start the update. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })
  if (!data?.available) return null
  const name = `${engineName(engine)} ${instance.engine_version}`
  return (
    <Alert
      tone="warning"
      title={`Update available for ${name}`}
      action={data.ready
        ? (
          <ConfirmationAction
            title={`Update ${name}?`}
            description="The database restarts, so apps lose their connection for a short time. The data stays. If the new version does not work, HostForge goes back to the old one."
            confirmLabel="Update"
            onConfirm={() => update.mutate()}
            trigger={<Button variant="outline" busy={update.isPending}>Update</Button>}
          />
        )
        : data.reason === "recent_backup_required" && <Button asChild variant="outline"><Link to={databaseTabPath(place, "backups")}>Open Backups</Link></Button>}
    >
      {data.ready ? "It is a tested version with fixes. Your data and its address stay the same." : (notReady[data.reason]?.(data.backup_max_age_hours) ?? "The database is not ready for it yet.")}
    </Alert>
  )
}

function Connect({ detail, instance, engine }: DatabasePageData) {
  const credential = detail.database_credentials?.[instance.id]
  const facts = [
    { label: "Host", text: instance.network_alias },
    { label: "Port", text: String(instance.internal_port) },
    { label: "Database", text: credential?.database_name },
    { label: "User name", text: credential?.username },
  ]
  return (
    <Tray title="Private connection">
      {credential && (
        <SecretURL
          label="Internal URL"
          hidden={hiddenURL(engine, credential.username, `${instance.network_alias}:${instance.internal_port}`, credential.database_name)}
          id={`${instance.id}/${credential.generation}`}
          load={() => api.databasePrivateURL(instance.id)}
          explain={errorText}
        />
      )}
      <Facts
        items={facts.map(({ label, text }) => ({
          label,
          mono: true,
          value: text ? <span className="inline-flex max-w-full items-center gap-1"><span className="min-w-0 wrap-anywhere">{text}</span><CopyButton text={text} label={`Copy: ${label}`} /></span> : "Known after the setup",
        }))}
      />
      <p className="border-t px-3.5 py-2.5 text-small text-muted-foreground">To use it, copy the internal URL into the variables of an app, then deploy the app. It works for every app on this server.</p>
    </Tray>
  )
}

function UseNow({ instance, running }: { instance: DatabaseInstanceDTO; running: boolean }) {
  const query = useQuery({ queryKey: ["database-instance", instance.id, "metrics"], queryFn: ({ signal }) => api.databaseMetrics(instance.id, signal), enabled: running, refetchInterval: 5_000 })
  const metric = query.data?.metric
  const cores = instance.cpu_limit_millis / 1000
  const storage = knownTime(instance.storage_checked_at) ? formatSize(instance.storage_used_bytes ?? 0) : "Not measured yet"
  return (
    <Tray title="Use now">
      {!running
        ? <EmptyState>The database does not run, so it uses no CPU and memory.</EmptyState>
        : !metric
          ? query.isError ? <LoadError what="CPU and memory" onRetry={() => void query.refetch()} /> : <LoadingRows label="Loading CPU and memory" rows={1} />
          : (
            <div className="flex flex-col gap-3.5 p-3.5 pb-0">
              <div className="grid grid-cols-2 gap-6">
                {/* 100% is one full core for Docker, and the limit of the database here. */}
                <Meter label="CPU" percent={metric.cpu_percent / cores} value={percentText(metric.cpu_percent / cores)} />
                <Meter label="Memory" percent={(metric.memory_bytes / instance.memory_limit_bytes) * 100} value={formatMemory(metric.memory_bytes)} />
              </div>
              <p className="text-small text-muted-foreground">It can use {cores} {cores === 1 ? "CPU core" : "CPU cores"} and {formatMemory(instance.memory_limit_bytes)} of memory.{query.isError && " These numbers are old. Trying again."}</p>
            </div>
          )}
      <Facts
        items={[
          { label: "Storage", mono: true, value: storage },
          ...(running && metric ? [
            { label: "Received", mono: true, value: formatSize(metric.network_rx_bytes) },
            { label: "Sent", mono: true, value: formatSize(metric.network_tx_bytes) },
          ] : []),
        ]}
      />
    </Tray>
  )
}

const shownLines = 200

function DatabaseLog({ data: { service, environment, instance, row, job } }: { data: DatabasePageData }) {
  const { hash } = useLocation()
  const section = useRef<HTMLElement>(null)
  useEffect(() => {
    if (hash === "#log") section.current?.scrollIntoView?.()
  }, [hash])
  const hasContainer = Boolean(instance.docker_container_id)
  const query = useQuery({
    queryKey: ["database-instance", instance.id, "logs"],
    queryFn: ({ signal }) => api.databaseLogs(instance.id, shownLines, signal),
    enabled: hasContainer,
    refetchInterval: row.state === "running" || job ? 5_000 : false,
  })
  const text = query.data?.logs ?? ""
  const lines = useMemo(() => logLines(text.split(/\r?\n/).map(formatRuntimeLogLine).join("\n")), [text])
  return (
    <section id="log" ref={section} className="min-w-0 scroll-mt-28">
      <Tray title="Log" aside={`last ${shownLines} lines`}>
        {!hasContainer
          ? <EmptyState>{job ? "The log starts when the database starts." : "This database has no container, so there is no log."}</EmptyState>
          : query.isPending
            ? <LoadingRows label="Loading the log" />
            : !query.data
              ? <LoadError what="the log" onRetry={() => void query.refetch()} />
              : <LogView label="database log" lines={lines} fileName={`${service.name}-${environment.toLowerCase()}.log`} empty="The database printed nothing yet." />}
      </Tray>
    </section>
  )
}
