import { useQuery } from "@tanstack/react-query"
import { useEffect, useMemo } from "react"
import { Link, Navigate, useLocation } from "react-router-dom"

import { api, APIError, type DeploymentDTO, type DeploymentStepDTO, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { Facts } from "@/components/facts"
import { ArrowSquareOutIcon } from "@/components/icons"
import { LogView } from "@/components/log-view"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { ServiceTabs } from "@/components/service-tabs"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Steps } from "@/components/steps"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { WebAddress } from "@/components/web-address"
import { CancelAction, DeploymentStatus, ReleaseAction, RunningDeployment } from "@/deployment-parts"
import { deploymentFailure, deploymentSteps, deploymentTime, errorExcerpt, failureTitle, isRunning, logLines, shortHash, startedBy } from "@/lib/deployments"
import { deploymentPath, oldTabPath, textLink } from "@/lib/links"
import { appState, type ServiceDetail } from "@/lib/services"
import { useRefreshAfterDeploys } from "@/project-queries"
import { useDeploymentLogStream } from "@/use-deployment-log-stream"

/** docs/ui-revamp-plan.md, screen 14. */
export function DeploymentScreen({ deploymentID }: { deploymentID: string }) {
  const { pathname, hash } = useLocation()
  const query = useQuery({
    queryKey: queryKeys.deployment(deploymentID),
    queryFn: ({ signal }) => api.deployment(deploymentID, signal),
    refetchInterval: ({ state }) => state.data && isRunning(state.data.deployment) ? 2_000 : 15_000,
  })
  useRefreshAfterDeploys()

  if (!query.data) {
    const gone = query.error instanceof APIError && query.error.status === 404
    return (
      <Page>
        <h1 className="text-title font-semibold tracking-tight">Deployment</h1>
        <Tray title="Steps">
          {gone
            ? <EmptyState action={<Button asChild variant="outline"><Link to="/deployments">Open deployments</Link></Button>}>This deployment does not exist any more.</EmptyState>
            : query.isError ? <LoadError what="this deployment" onRetry={() => void query.refetch()} /> : <LoadingRows label="Loading the deployment" />}
        </Tray>
      </Page>
    )
  }
  // Links from GitHub, messages and older versions know only the ID.
  const address = deploymentPath(query.data.deployment)
  if (pathname.replace(/\/$/, "") !== address) return <Navigate replace to={address + hash} />
  return <Deployment key={deploymentID} deployment={query.data.deployment} />
}

function Deployment({ deployment }: { deployment: DeploymentDTO }) {
  const running = isRunning(deployment)
  const stepsQuery = useQuery({ queryKey: [...queryKeys.deployment(deployment.id), "steps"], queryFn: ({ signal }) => api.deploymentSteps(deployment.id, signal) })
  // The last step can be saved just after the result.
  const { refetch: refetchSteps } = stepsQuery
  useEffect(() => { if (!running) void refetchSteps() }, [running, refetchSteps])
  const service = useQuery({ queryKey: queryKeys.service(deployment.service_id), queryFn: ({ signal }) => api.service(deployment.service_id, signal), enabled: Boolean(deployment.application_id), refetchInterval: 15_000 })
  const log = useDeploymentLog(deployment)
  const records = stepsQuery.data?.steps ?? []
  const excerpt = useMemo(() => deployment.status === "FAILED" ? errorExcerpt(log.lines) : [], [deployment.status, log.lines])
  const place = `${deployment.service_name ?? "This service"} in ${deployment.environment_name ?? "this environment"}`

  return (
    <Page>
      <PageHeader title={pageTitle(deployment, records)} context={<DeploymentStatus deployment={deployment} />} actions={<Actions deployment={deployment} />} />
      <p className="-mt-2 text-body wrap-anywhere text-muted-foreground">
        {deployment.commit_message && <span className="font-semibold text-foreground">{deployment.commit_message} </span>}
        {place}
      </p>
      {deployment.application_id && <ServiceTabs active="Deployments" serviceID={deployment.service_id} applicationID={deployment.application_id} environment={{ id: deployment.environment_id, name: deployment.environment_name ?? "" }} />}

      {deployment.status === "FAILED" && <Failure deployment={deployment} service={service.data} />}
      {deployment.status === "CANCELLED" && <p className="text-body">You cancelled this deploy. {whatIsLive(deployment, service.data)}</p>}

      {running
        ? <RunningDeployment deployment={deployment} title="Steps" />
        : (
          <Tray title="Steps" aside={`Took ${deploymentTime(deployment)}`}>
            {stepsQuery.isPending
              ? <LoadingRows label="Loading the steps" rows={1} />
              : stepsQuery.isError
                ? <LoadError what="the steps" onRetry={() => void stepsQuery.refetch()} />
                : <div className="p-3.5"><Steps steps={deploymentSteps(deployment, records)} /></div>}
          </Tray>
        )}

      {excerpt.length > 0 && (
        <Tray title="Where it stopped" aside={<a href="#log" className={textLink}>Full log</a>}>
          <div className="overflow-x-auto p-3.5 font-mono text-small text-muted-foreground">
            {excerpt.map((line) => <div key={line.id} className={line.error ? "whitespace-pre-wrap wrap-anywhere text-bad" : "whitespace-pre-wrap wrap-anywhere"}>{line.text}</div>)}
          </div>
        </Tray>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(20rem,1fr)] xl:items-start">
        <section id="log" className="min-w-0 scroll-mt-28">
          <Tray title="Log" aside={<span role="status">{log.note}</span>}>
            {log.failed
              ? <LoadError what="the log" onRetry={log.retry} />
              : log.pending
                ? <LoadingRows label="Loading the log" rows={5} />
                : <LogView label="deployment log" lines={log.lines} fileName={`${deployment.service_name ?? "deployment"}-${deployment.id.slice(0, 8)}.log`} empty={running ? "The first lines show here when the deploy starts." : "This deploy wrote no log."} />}
          </Tray>
        </section>
        <Details deployment={deployment} repository={service.data?.service.repo_url} />
      </div>
    </Page>
  )
}

function pageTitle(deployment: DeploymentDTO, records: readonly DeploymentStepDTO[]) {
  const name = deployment.service_name ?? "service"
  switch (deployment.status) {
    case "QUEUED": return `Waiting to deploy ${name}`
    case "BUILDING": return `Deploying ${name}`
    case "SUCCESS": return deployment.is_active ? `${name} is live` : `An older version of ${name}`
    case "FAILED": return failureTitle(deployment, records)
    case "CANCELLED": return "Deploy cancelled"
  }
}

function Actions({ deployment }: { deployment: DeploymentDTO }) {
  if (isRunning(deployment)) return <CancelAction deployment={deployment} />
  const { public_url: url } = deployment
  return (
    <>
      <ReleaseAction deployment={deployment} variant={url ? "outline" : "default"} rollBackLabel="Roll back to this version" />
      {url && <Button asChild><a href={url} target="_blank" rel="noreferrer"><ArrowSquareOutIcon />Open</a></Button>}
    </>
  )
}

/** What visitors get now, after a deploy that did not go live. */
function whatIsLive(deployment: DeploymentDTO, detail?: ServiceDetail) {
  const state = detail?.environment_states.find((item) => item.environment_id === deployment.environment_id)
  if (!detail) return ""
  if (!state?.active_deployment_id) return `Nothing is live in ${deployment.environment_name} yet.`
  if (state.active_deployment && Date.parse(state.active_deployment.created_at) > Date.parse(deployment.created_at)) return "A newer version is live now."
  return appState(state.active_deployment_id, state.desired_state, state.current_container).state === "running" ? "The previous version is still running." : "The previous version does not run now."
}

function Failure({ deployment, service }: { deployment: DeploymentDTO; service?: ServiceDetail }) {
  const fix = likelyFix(deployment)
  return (
    <Alert title={deploymentFailure(deployment)} action={fix && <Button asChild variant="outline">{fix.href.startsWith("#") ? <a href={fix.href}>{fix.label}</a> : <Link to={fix.href}>{fix.label}</Link>}</Button>}>
      {whatIsLive(deployment, service)} HostForge does not try again by itself.
    </Alert>
  )
}

/** The button for the reason. "Deploy again" is always in the header. */
function likelyFix(deployment: DeploymentDTO) {
  const tab = (name: "settings" | "environment") => oldTabPath({ projectID: deployment.application_id ?? "", serviceID: deployment.service_id, environment: deployment.environment_name ?? "" }, name)
  switch (deployment.error_message) {
    case "clone_failed":
    case "git_auth_prepare_failed": return { label: "Check GitHub", href: "/settings" }
    case "health_check_failed": return { label: "Check the health path", href: tab("settings") }
    case "database_binding_variable_conflict": return { label: "Edit variables", href: tab("environment") }
    case "low_disk_space": return { label: "See server storage", href: "/health" }
    case "disk_space_check_failed":
    case "interrupted":
    case "enqueue_failed": return undefined
    default: return { label: "Open the log", href: "#log" }
  }
}

/** The live log while the deploy runs, then the saved one. */
function useDeploymentLog(deployment: DeploymentDTO) {
  const running = isRunning(deployment)
  const live = useDeploymentLogStream(deployment.id, running)
  const saved = useQuery({ queryKey: [...queryKeys.deployment(deployment.id), "logs"], queryFn: ({ signal }) => api.deploymentLogs(deployment.id, signal), enabled: !running, retry: false })
  // A deploy that never started has no log file. That is not an error.
  const noFile = saved.error instanceof APIError && saved.error.status === 404
  const text = saved.data?.text ?? live.text
  const lines = useMemo(() => logLines(text), [text])
  const notes = { idle: "Waiting", connecting: "Connecting", connected: "Live", reconnecting: "Connection lost. Trying again.", ended: "Finished", error: live.error }

  return {
    lines,
    note: running ? notes[live.connection] : lines.length >= savedLines ? `Last ${savedLines} lines` : undefined,
    pending: !running && saved.isPending && !text,
    failed: !running && saved.isError && !noFile && !text,
    retry: () => void saved.refetch(),
  }
}

/** The server sends this many lines of a saved log. */
const savedLines = 1000

function Details({ deployment, repository = "" }: { deployment: DeploymentDTO; repository?: string }) {
  const exact = (value: string) => new Date(value).toLocaleString()
  const commitURL = /^https:\/\/github\.com\//.test(repository) ? `${repository.replace(/\.git$/, "")}/commit/${deployment.commit_hash}` : undefined
  const hash = deployment.commit_hash && <span title={deployment.commit_hash}>{shortHash(deployment)}</span>
  const place = { application_id: deployment.application_id, environment_id: deployment.environment_id, service_id: deployment.service_id }

  return (
    <Tray title="Details">
      <Facts
        items={[
          ...(deployment.public_url ? [{ label: "Address", value: <WebAddress url={deployment.public_url} copy /> }] : []),
          { label: "Commit", mono: true, value: !hash ? "Not known yet" : commitURL ? <a href={commitURL} target="_blank" rel="noreferrer" className="focus-ring rounded-control hover:underline">{hash}</a> : hash },
          { label: "Branch", mono: true, value: deployment.branch || "Not saved" },
          { label: "Started by", value: startedBy(deployment) },
          ...(deployment.rollback_of ? [{ label: "Goes back to", mono: true, value: <Link to={deploymentPath({ ...place, id: deployment.rollback_of })} className="focus-ring rounded-control hover:underline">{deployment.rollback_of.slice(0, 8)}</Link> }] : []),
          { label: "Stack", value: deployment.stack_label || deployment.stack_kind || "Known after the build" },
          { label: "Started", mono: true, value: exact(deployment.created_at) },
          ...(isRunning(deployment) ? [] : [{ label: "Ended", mono: true, value: exact(deployment.updated_at) }]),
        ]}
      />
    </Tray>
  )
}
