import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { Link } from "react-router-dom"

import { api, APIError, queryKeys, type SettingsDTO, type SystemStatusDTO } from "@/api"
import { Alert } from "@/components/alert"
import { Meter } from "@/components/blocks"
import { CopyButton } from "@/components/copy-button"
import { type Fact, Facts } from "@/components/facts"
import { ArrowClockwiseIcon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { errorText, formatGigabytes, formatSize } from "@/lib/format"
import { explainCheck, healthReport } from "@/lib/health"
import { textLink } from "@/lib/links"
import { failedChecks, freeSpace, freeSpaceForBuilds, rootDisk } from "@/lib/problems"
import { useSystemStatus } from "@/project-queries"
import { useToast } from "@/toast-provider"

/** docs/ui-revamp-plan.md, screen 28. */
export function HealthScreen() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const status = useSystemStatus()
  const settings = useQuery({ queryKey: queryKeys.settings, queryFn: ({ signal }) => api.settings(signal) })
  const host = useQuery({ queryKey: queryKeys.hostSnapshot, queryFn: ({ signal }) => api.hostSnapshot(signal), refetchInterval: 5_000 })
  const checkAgain = useMutation({
    // Asks for new checks. The normal answer can be a few seconds old.
    mutationFn: () => api.settingsAction("refresh-status"),
    onSuccess: (fresh) => queryClient.setQueryData(queryKeys.systemStatus, fresh),
    onError: (error) => toast(`Could not check the server. ${errorText(error)}`, { tone: "error" }),
  })
  const checks = status.data?.checks
  const failed = checks ? failedChecks(checks).length : 0

  return (
    <Page>
      <PageHeader title="Health" actions={<Button variant="outline" busy={checkAgain.isPending} onClick={() => checkAgain.mutate()}>{!checkAgain.isPending && <ArrowClockwiseIcon />}Check again</Button>} />
      <Tray title="Server checks" aside={checks && (failed ? `${failed} of ${checks.length} failed` : "all fine")}>
        {checks
          ? <ul className="divide-y">{checks.map((check) => <CheckRow key={check.id} check={check} />)}</ul>
          : status.isError ? <LoadError what="the server checks" onRetry={() => void status.refetch()} /> : <LoadingRows label="Loading the server checks" />}
      </Tray>
      <Routes managed={settings.data && Boolean(settings.data.caddy.root_config)} />
      <Storage settings={settings.data} host={host.data} failed={host.isError} onRetry={() => void host.refetch()} />
      <Report text={status.data && settings.data && !host.isPending ? healthReport({ status: status.data, settings: settings.data, sample: host.data?.sample }) : undefined} failed={status.isError || settings.isError} onRetry={() => { void status.refetch(); void settings.refetch() }} />
    </Page>
  )
}

type Check = SystemStatusDTO["checks"][number]

function CheckRow({ check }: { check: Check }) {
  const { name, job, tone, label, note, command } = explainCheck(check)
  return (
    <li className="p-3.5">
      <div className="flex items-center justify-between gap-4">
        <p className="min-w-0 text-body font-semibold">{name}{job && <span className="block text-small font-normal text-muted-foreground">{job}</span>}</p>
        <Status tone={tone}>{label}</Status>
      </div>
      {note && <div className="mt-2 max-w-prose text-body">{note}{command && <Command>{command}</Command>}</div>}
    </li>
  )
}

function Command({ children }: { children: string }) {
  return <span className="mt-1 flex items-center gap-1"><code className="font-mono text-small text-foreground select-all wrap-anywhere">{children}</code><CopyButton text={children} label="Copy the command" /></span>
}

/** The words that Caddy prints about a mistake. */
function Output({ children }: { children: ReactNode }) {
  return <pre className="mt-2 max-h-60 overflow-auto font-mono text-small whitespace-pre-wrap text-foreground wrap-anywhere">{children}</pre>
}

function Routes({ managed }: { managed?: boolean }) {
  const queryClient = useQueryClient()
  const run = useMutation({
    mutationFn: (action: "caddy-validate" | "caddy-sync") => api.settingsAction(action),
    // Broken domains can work after this.
    onSettled: () => Promise.all([queryKeys.systemStatus, queryKeys.allDomains, ["domains"]].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  })
  const running = run.isPending && run.variables
  const synced = run.isSuccess && run.variables === "caddy-sync"
  // Only a config check has the words of Caddy in its message.
  const output = run.error instanceof APIError && run.error.code === "caddy_validation_failed" ? run.error.message : undefined

  return (
    <>
      <Tray title="Routes">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 p-3.5">
          <p className="min-w-0 flex-1 basis-72 text-body text-muted-foreground">
            {managed === false
              ? "HostForge does not manage Caddy on this server. Set HOSTFORGE_CADDY_ROOT_CONFIG to the path of your Caddyfile and restart HostForge."
              : "A route sends the visitors of one address to one app. HostForge writes them after each deploy. Sync them if an address does not work."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" busy={running === "caddy-validate"} disabled={!managed || run.isPending} onClick={() => run.mutate("caddy-validate")}>Check routes</Button>
            <Button variant="outline" busy={running === "caddy-sync"} disabled={!managed || run.isPending} onClick={() => run.mutate("caddy-sync")}>Sync routes</Button>
          </div>
        </div>
        {run.isSuccess && <p role="status" className="border-t p-3.5 text-body">{synced ? syncText(run.data) : "The routes are correct. Caddy accepts them."}</p>}
      </Tray>
      {run.isError && (
        <Alert title={run.variables === "caddy-sync" ? "The routes were not synced" : "Caddy does not accept the routes"}>
          {output ? <>Caddy says:<Output>{output}</Output></> : run.variables === "caddy-sync" ? "Caddy still uses the old ones. Press \"Check routes\" to see the mistake." : errorText(run.error)}
        </Alert>
      )}
    </>
  )
}

/** The server skips the work when the routes did not change since the last sync. */
function syncText({ routes, skipped }: Record<string, unknown>) {
  const count = `${Number(routes)} ${routes === 1 ? "route" : "routes"}`
  return skipped ? `Nothing to change. The ${count} ${routes === 1 ? "is" : "are"} up to date.` : `Done. HostForge wrote ${count}.`
}

type StorageProps = { settings?: SettingsDTO; host?: Awaited<ReturnType<typeof api.hostSnapshot>>; failed: boolean; onRetry: () => void }

function Storage({ settings, host, failed, onRetry }: StorageProps) {
  const databases = useQuery({ queryKey: queryKeys.databases, queryFn: ({ signal }) => api.databases(signal) })
  const disk = host?.sample && rootDisk(host.sample)
  if (!disk) {
    return (
      <Tray title="Storage">
        {host ? <EmptyState>This server does not report its disk.</EmptyState> : failed ? <LoadError what="the storage" onRetry={onRetry} /> : <LoadingRows label="Loading the storage" rows={2} />}
      </Tray>
    )
  }
  const free = freeSpace(disk)
  const inDatabases = databases.data?.databases.reduce((sum, { storage_used_bytes }) => sum + storage_used_bytes, 0)
  const size = (bytes?: number) => bytes === undefined || bytes < 0 ? "Not known" : formatSize(bytes)
  const own = settings?.paths
  const items: Fact[] = [
    { label: "Free", mono: true, value: `${formatGigabytes(free)} of ${formatGigabytes(disk.total_bytes)}` },
    { label: "Databases", mono: true, value: inDatabases ? <Link to="/databases" className={textLink}>{size(inDatabases)}</Link> : size(inDatabases) },
    { label: "Deploy logs", mono: true, value: size(own?.logs_dir_size_bytes) },
    { label: "HostForge's own data", mono: true, value: size(own?.db_size_bytes) },
  ]
  return (
    <>
      {free < freeSpaceForBuilds && <Alert tone="warning" title="The disk is almost full">HostForge needs {formatGigabytes(freeSpaceForBuilds)} for a build, unless you changed that limit. Delete databases you do not use, or get a larger disk.</Alert>}
      <Tray title="Storage">
        <div className="p-3.5 pb-0"><Meter label="Disk used" percent={disk.used_pct} /></div>
        <Facts items={items} />
        <div className="border-t p-3.5 text-body text-muted-foreground">App images and builds use space too. HostForge does not measure them, but Docker does:<Command>docker system df</Command></div>
      </Tray>
    </>
  )
}

function Report({ text, failed, onRetry }: { text?: string; failed: boolean; onRetry: () => void }) {
  return (
    <Tray title="Report" aside={text && <CopyButton text={text} label="Copy the report">Copy</CopyButton>}>
      {text
        ? (
          <div className="p-3.5">
            <p className="text-body text-muted-foreground">Paste this into a bug report. It has no keys, names, addresses or folders.</p>
            <Output>{text}</Output>
          </div>
        )
        : failed ? <LoadError what="the report" onRetry={onRetry} /> : <LoadingRows label="Loading the report" />}
    </Tray>
  )
}
