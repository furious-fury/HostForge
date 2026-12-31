import { useMutation } from "@tanstack/react-query"
import type { ComponentProps, ReactElement } from "react"
import { Link, useNavigate } from "react-router-dom"

import { api } from "@/api"
import { Alert } from "@/components/alert"
import { ConfirmationAction } from "@/components/confirmation-action"
import { ArrowClockwiseIcon, DeployIcon, PlayIcon, TextAlignLeftIcon } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { WebAddress } from "@/components/web-address"
import { When } from "@/components/when"
import { DeploymentStatus } from "@/deployment-parts"
import { errorText } from "@/lib/format"
import { deploymentPath, textLink } from "@/lib/links"
import { isDeploying, type ServiceRow } from "@/lib/services"
import { useRefreshServices } from "@/project-queries"
import { useToast } from "@/toast-provider"

type Trigger = ReactElement<ComponentProps<typeof Button>>

const whyNot = (error: Error) => error.message === "service_database_restore_runs"
  ? "A restore replaces the data of its database now. Try again when that is done."
  : errorText(error)

/** Start runs at once. Restart asks first, because requests can fail while it runs. */
export function RestartAction({ row, trigger }: { row: ServiceRow; trigger: Trigger }) {
  const toast = useToast()
  const refresh = useRefreshServices()
  const start = row.state === "stopped"
  const place = `${row.service}, ${row.environment}`
  const action = useMutation<unknown, Error>({
    mutationFn: () => row.instanceID ? api.databaseRuntimeAction(row.instanceID, start ? "start" : "restart") : api.restartService(row.serviceID, row.environmentID),
    // A database answers before the work is done. Its row shows the rest.
    onSuccess: async () => { toast(`${place}: ${start ? "start" : "restart"} ${row.instanceID ? "requested" : "done"}.`); await refresh() },
    onError: (error) => toast(`Could not ${start ? "start" : "restart"} ${place}. ${whyNot(error)}`, { tone: "error", duration: 8000 }),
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

/** Stops an app or a database. */
export function StopAction({ row, trigger }: { row: ServiceRow; trigger: Trigger }) {
  const toast = useToast()
  const refresh = useRefreshServices()
  const place = `${row.service}, ${row.environment}`
  const action = useMutation<unknown, Error>({
    mutationFn: () => row.instanceID ? api.databaseRuntimeAction(row.instanceID, "stop") : api.stopService(row.serviceID, row.environmentID),
    onSuccess: async () => { toast(`${place}: ${row.instanceID ? "stop requested" : "stopped"}.`); await refresh() },
    onError: (error) => toast(`Could not stop ${place}. ${whyNot(error)}`, { tone: "error", duration: 8000 }),
  })
  return (
    <ConfirmationAction
      trigger={<trigger.type {...trigger.props} busy={action.isPending} />}
      title={`Stop ${row.service} in ${row.environment}?`}
      description={row.instanceID ? "Apps cannot reach their data until you start it again. The data stays." : "Nobody can reach the app until you start it or deploy it again."}
      confirmLabel="Stop"
      onConfirm={() => action.mutate()}
    />
  )
}

/** After a change that the running app does not have yet. */
export function DeployToUse({ row, what }: { row: ServiceRow; what: string }) {
  if (isDeploying(row)) return null
  return (
    <Alert tone="warning" title={`Deploy to use the new ${what}`} action={row.canDeploy && <DeployAction row={row} watch trigger={<Button variant="outline">Deploy now</Button>} />}>
      The app still has the old {what}. A restart does not change that.
    </Alert>
  )
}

export function Repository({ url }: { url: string }) {
  const name = url.replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "")
  if (!/^https:\/\//.test(url)) return name
  return <a href={url} target="_blank" rel="noreferrer" className="focus-ring rounded-control hover:underline">{name}</a>
}

/** Deploys the newest commit. `watch` opens that deploy. */
export function DeployAction({ row, trigger, watch = false }: { row: ServiceRow; trigger: Trigger; watch?: boolean }) {
  const toast = useToast()
  const navigate = useNavigate()
  const refresh = useRefreshServices()
  const deploy = useMutation({
    mutationFn: () => api.deploy(row.serviceID, row.environmentID),
    onSuccess: async ({ deployment }) => {
      if (watch) navigate(deploymentPath({ ...deployment, application_id: row.projectID }))
      await refresh()
    },
    onError: (error) => toast(`Could not deploy ${row.service}, ${row.environment}. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })
  return (
    <trigger.type {...trigger.props} disabled={isDeploying(row)} busy={deploy.isPending} onClick={() => deploy.mutate()}>
      {!deploy.isPending && <DeployIcon />}
      {trigger.props.children}
    </trigger.type>
  )
}

/** The cells of a table of services. */
export function LastDeploy({ row }: { row: ServiceRow }) {
  if (row.instanceID) return "None"
  if (!row.lastDeployment) return row.liveDeploymentID ? <Link to={`/deployments/${row.liveDeploymentID}`} className={textLink}>Open</Link> : "None yet"
  return (
    <Link to={deploymentPath(row.lastDeployment)} className={`${textLink} inline-flex items-center gap-2 whitespace-nowrap`}>
      <DeploymentStatus deployment={row.lastDeployment} />
      <span className="font-mono text-small font-normal text-muted-foreground"><When at={row.lastDeployment.created_at} /></span>
    </Link>
  )
}

export function ServiceAddress({ row }: { row: ServiceRow }) {
  if (row.url) return <WebAddress url={row.url} className="md:max-w-36 2xl:max-w-80" />
  return row.internalAddress ? <span title="Apps on this server use this address">{row.internalAddress}</span> : "None"
}

export function RowActions({ row }: { row: ServiceRow }) {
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
