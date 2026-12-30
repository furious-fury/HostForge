import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router-dom"

import { api, type DeploymentDTO, queryKeys, type ServiceDTO, type ServiceEnvironmentStateDTO } from "@/api"
import { PartsTray } from "@/compose-parts"
import { Alert } from "@/components/alert"
import { Meter } from "@/components/blocks"
import { DataTable } from "@/components/data-table"
import { Facts } from "@/components/facts"
import { ArrowClockwiseIcon } from "@/components/icons"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { When } from "@/components/when"
import { Change, DeploymentStatus, ReleaseAction, RunningDeployment } from "@/deployment-parts"
import { isRunning } from "@/lib/deployments"
import { isLocalName } from "@/lib/domains"
import { formatMemory, percentText, relativeTime } from "@/lib/format"
import { type ServicePlace, serviceTabPath, textLink } from "@/lib/links"
import { findProblems } from "@/lib/problems"
import type { ServiceRow } from "@/lib/services"
import { DeployAction, Repository, RestartAction } from "@/service-parts"
import { ServicePage, type ServicePageData } from "@/service-page"

/** docs/ui-revamp-plan.md, screen 12. */
export function ServiceScreen({ place }: { place: ServicePlace }) {
  return <ServicePage place={place} tab="Overview">{(data) => <ServiceOverview {...data} />}</ServicePage>
}

function ServiceOverview({ service, row, state, latest }: ServicePageData) {
  if (!latest.length && row.state === "not deployed") {
    return (
      <Tray title="Not deployed yet">
        <EmptyState action={<DeployAction row={row} watch trigger={<Button>Deploy</Button>} />}>HostForge gets the code, builds it and puts it online. You can watch every step.</EmptyState>
      </Tray>
    )
  }

  return (
    <>
      {findProblems({ rows: [row], backups: new Map() }).map(({ id, tone, title, detail, action }) => (
        <Alert key={id} tone={tone} title={title} action={"restart" in action
          ? <RestartAction row={action.restart} trigger={<Button variant="outline"><ArrowClockwiseIcon />Restart</Button>} />
          // The Deploy button in the header fixes this one.
          : action.href !== row.href && <Button asChild variant="outline"><Link to={action.href}>{action.label}</Link></Button>}
        >
          {detail}
        </Alert>
      ))}
      {latest.filter(isRunning).map((deployment) => <RunningDeployment key={deployment.id} deployment={deployment} />)}
      {row.liveDeploymentID && <PublicAddress row={row} status={state?.public_url_status} />}
      {state?.current_container?.parts && <PartsTray row={row} parts={state.current_container.parts} />}

      <Tray title="Latest deployments" aside={<Link to={serviceTabPath(row, "deployments")} className={textLink}>View all</Link>}>
        <DataTable label="Latest deployments" columns={deploymentColumns} rows={latest} rowKey={({ id }) => id} />
      </Tray>
      <div className="grid gap-4 xl:grid-cols-2">
        <UseNow row={row} runs={row.state === "running" || Boolean(state?.current_container?.parts?.some(({ runtime }) => runtime?.state === "running"))} />
        <Source service={service} row={row} state={state} />
      </div>
    </>
  )
}

const deploymentColumns = [
  { label: "Change", render: (item: DeploymentDTO) => <Change deployment={item} /> },
  { label: "Result", render: (item: DeploymentDTO) => <DeploymentStatus deployment={item} /> },
  { label: "When", render: (item: DeploymentDTO) => <When at={item.created_at} />, mono: true },
  { label: "Actions", render: (item: DeploymentDTO) => <span className="flex max-md:-mr-4 md:-mx-3 md:-my-1.5"><ReleaseAction deployment={item} /></span> },
]

/** Only when there is something to do: no address, or an address without HTTPS. */
function PublicAddress({ row, status }: { row: ServiceRow; status?: ServiceEnvironmentStateDTO["public_url_status"] }) {
  const button = (label: string, href: string) => <Button asChild variant="outline"><Link to={href}>{label}</Link></Button>
  const domains = serviceTabPath(row, "domains")

  if (status === "route_sync_failed") return <Alert tone="warning" title="The address does not work yet" action={button("Open Health", "/health")}>The web server did not accept it. Health says why.</Alert>
  if (row.url?.startsWith("http://") && !isLocalName(new URL(row.url).hostname)) {
    return (
      <Alert tone="warning" title="The address has no HTTPS yet" action={button("Use your own domain", "/settings/address")}>
        It opens over HTTP for now. HTTPS starts when Caddy gets a certificate, and Caddy keeps trying. sslip.io shares its certificate limit with everyone who uses it, so this can take a while. Your own domain does not have that wait.
      </Alert>
    )
  }
  if (row.url) return null
  if (status === "platform_domain_required") {
    return (
      <Alert tone="warning" title="HostForge does not know this server's public IP address" action={button("Set up an address", "/settings/address")}>
        The app runs, but nobody can open it. Set HOSTFORGE_DNS_SERVER_IPV4 on the server and restart HostForge to get a free sslip.io address, or use your own domain.
      </Alert>
    )
  }
  if (status === "platform_state_unavailable" || status === "platform_domain_generation_failed") return <Alert tone="warning" title="HostForge could not make an address" action={button("Open Address", "/settings/address")}>The app runs, but nobody can open it. Check the domain of HostForge.</Alert>
  return <Alert tone="warning" title="No public address" action={button("Add a domain", domains)}>Only apps on this server can reach this one.</Alert>
}

/** An app with a part that is down can still have other parts that run. */
function UseNow({ row, runs }: { row: ServiceRow; runs: boolean }) {
  const metrics = useQuery({ queryKey: queryKeys.serviceMetrics(row.serviceID, row.environmentID, 1), queryFn: ({ signal }) => api.serviceMetrics(row.serviceID, row.environmentID, 1, signal), refetchInterval: 10_000, enabled: runs })
  const host = useQuery({ queryKey: queryKeys.hostSnapshot, queryFn: ({ signal }) => api.hostSnapshot(signal), refetchInterval: 5_000 })
  const sample = metrics.data?.sample ?? metrics.data?.samples.at(-1)
  const serverMemory = host.data?.sample?.mem.total_bytes

  return (
    <Tray title="Use now" aside={<Link to={serviceTabPath(row, "metrics")} className={textLink}>History</Link>}>
      {!runs
        ? <EmptyState>The app does not run, so it uses nothing.</EmptyState>
        : metrics.isPending
          ? <LoadingRows label="Loading CPU and memory" rows={1} />
          : metrics.isError && !sample
            ? <LoadError what="CPU and memory" onRetry={() => void metrics.refetch()} />
            : !sample
              ? <EmptyState>{metrics.data?.supported ? "The first numbers come in a few seconds." : "This server does not report the CPU and memory of an app."}</EmptyState>
              : (
                <div className="flex flex-col gap-3.5 p-3.5">
                  <div className="grid grid-cols-2 gap-6">
                    <Meter label="CPU" percent={sample.cpu_percent} value={percentText(sample.cpu_percent)} />
                    <Meter label="Memory" percent={serverMemory ? (sample.memory_bytes / serverMemory) * 100 : 0} value={formatMemory(sample.memory_bytes)} />
                  </div>
                  <p className="text-small text-muted-foreground">
                    100% CPU is one full core.{serverMemory ? ` The server has ${formatMemory(serverMemory)} of memory.` : ""}
                    {metrics.data?.stale && ` These numbers are from ${relativeTime(sample.sampled_at)}.`}
                  </p>
                </div>
              )}
    </Tray>
  )
}

function Source({ service, row, state }: { service: ServiceDTO; row: ServiceRow; state?: ServiceEnvironmentStateDTO }) {
  return (
    <Tray title="Source" aside={<Link to={serviceTabPath(row, "settings")} className={textLink}>Change</Link>}>
      <Facts
        items={[
          { label: "Repository", mono: true, value: <Repository url={service.repo_url} /> },
          { label: "Branch", mono: true, value: state?.branch || row.lastDeployment?.branch || "None" },
          { label: "Automatic deploy", value: state ? state.auto_deploy ? "On every push" : "Off" : "Unknown" },
          { label: "Stack", value: service.stack_label || service.stack_kind || "Known after the first build" },
          ...(service.root_directory ? [{ label: "Folder", mono: true, value: service.root_directory }] : []),
          { label: "Health check", mono: true, value: `${service.health_check_path} on port ${service.internal_port}` },
        ]}
      />
    </Tray>
  )
}
