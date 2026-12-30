import { useMutation, useQuery } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { Link, useNavigate } from "react-router-dom"

import { api, type DeploymentDTO, queryKeys } from "@/api"
import { ConfirmationAction } from "@/components/confirmation-action"
import { ArrowClockwiseIcon } from "@/components/icons"
import { Status } from "@/components/status"
import { Steps } from "@/components/steps"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { deploymentResult, deploymentSteps, isRunning, shortHash } from "@/lib/deployments"
import { elapsedTime, errorText } from "@/lib/format"
import { deploymentPath, textLink } from "@/lib/links"
import { useDeployments, useRefreshServices } from "@/project-queries"
import { useToast } from "@/toast-provider"

export function DeploymentStatus({ deployment }: { deployment: DeploymentDTO }) {
  const { tone, label } = deploymentResult(deployment)
  return <Status tone={tone}>{label}</Status>
}

/** What changed: the commit message, then the commit and branch. Links to the deployment. */
export function Change({ deployment }: { deployment: DeploymentDTO }) {
  const { commit_message: message, commit_hash: hash, branch } = deployment
  const title = message || (hash ? `Commit ${shortHash(deployment)}` : isRunning(deployment) ? "Newest commit" : "Stopped before it had the code")
  const facts = [message && shortHash(deployment), branch].filter(Boolean).join(" on ")
  return (
    <span className="block min-w-0 md:min-w-52">
      <Link to={deploymentPath(deployment)} title={title} className={textLink}><span className="line-clamp-2 wrap-anywhere">{title}</span></Link>
      {facts && <span className="block truncate font-mono text-small font-normal text-muted-foreground">{facts}</span>}
    </span>
  )
}

/** The steps of a deploy that runs now. `title` is for a page that is about this deploy. */
export function RunningDeployment({ deployment, title }: { deployment: DeploymentDTO; title?: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const records = useQuery({ queryKey: [...queryKeys.deployment(deployment.id), "steps"], queryFn: ({ signal }) => api.deploymentSteps(deployment.id, signal), refetchInterval: 2_000 })
  const steps = deploymentSteps(deployment, records.data?.steps ?? [])
  const current = steps.findIndex(({ state }) => state === "running")

  return (
    <Tray running title={title ?? `Deploying ${deployment.application_name} / ${deployment.service_name}`} aside={current < 0 ? "Waiting to start" : `Step ${current + 1} of ${steps.length}`}>
      <div className="flex flex-col gap-1 px-3.5 pt-3.5 pb-1">
        <Steps steps={steps} />
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3">
          <p className="text-small text-muted-foreground">
            {deployment.environment_name}, <span className="font-mono">{elapsedTime(now - Date.parse(deployment.created_at))}</span>
            {deployment.status === "QUEUED" && <Waiting deployment={deployment} />}
          </p>
          {!title && <Link to={`${deploymentPath(deployment)}#log`} className={`${textLink} flex min-h-11 items-center text-body`}>Open the log</Link>}
        </div>
      </div>
    </Tray>
  )
}

/** The server does not say what a deploy waits for. It runs one deploy at a time for each app and environment. */
function Waiting({ deployment }: { deployment: DeploymentDTO }) {
  const { running } = useDeployments()
  const first = running.find((other) => other.status === "BUILDING" && other.service_id === deployment.service_id && other.environment_id === deployment.environment_id)
  if (first) return <>. It starts when <Link to={deploymentPath(first)} className={textLink}>the deploy before it</Link> ends.</>
  return running.some((other) => other.status === "BUILDING") ? <>. Another deploy is running.</> : null
}

/**
 * The one thing to do with a deploy that ended: go back to it when it worked and
 * was replaced, or deploy the same commit again.
 */
export function ReleaseAction({ deployment, variant = "ghost", rollBackLabel = "Roll back" }: { deployment: DeploymentDTO; variant?: "default" | "outline" | "ghost"; rollBackLabel?: string }) {
  const toast = useToast()
  const navigate = useNavigate()
  const refresh = useRefreshServices()
  const rollsBack = deployment.status === "SUCCESS" && !deployment.is_active
  const action = useMutation({
    mutationFn: () => {
      if (rollsBack) return api.rollback(deployment.id)
      // A deploy that never got the code has no commit to deploy again.
      return deployment.commit_hash ? api.redeploy(deployment.id) : api.deploy(deployment.service_id, deployment.environment_id)
    },
    onSuccess: async ({ deployment: next }) => {
      navigate(deploymentPath({ ...next, application_id: deployment.application_id }))
      await refresh()
    },
    onError: (error) => toast(`Could not ${rollsBack ? "roll back" : "deploy again"}. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })
  if (isRunning(deployment)) return null
  if (!rollsBack) return <Button variant={variant} busy={action.isPending} onClick={() => action.mutate()}>{variant !== "ghost" && !action.isPending && <ArrowClockwiseIcon />}Deploy again</Button>
  return (
    <ConfirmationAction
      trigger={<Button variant={variant} busy={action.isPending}>{rollBackLabel}</Button>}
      title={`Roll back to ${deployment.commit_message ? `“${deployment.commit_message}”` : shortHash(deployment)}?`}
      description="HostForge builds this version again, with the variables you have now. The live version keeps running until the old one answers."
      confirmLabel="Roll back"
      onConfirm={() => action.mutate()}
    />
  )
}

export function CancelAction({ deployment }: { deployment: DeploymentDTO }) {
  const toast = useToast()
  const refresh = useRefreshServices()
  const cancel = useMutation({
    mutationFn: () => api.cancelDeployment(deployment.id),
    onSuccess: refresh,
    onError: async (error) => { toast(`Could not cancel this deploy. ${errorText(error)}`, { tone: "error", duration: 8000 }); await refresh() },
  })
  return (
    <ConfirmationAction
      trigger={<Button variant="outline" busy={cancel.isPending}>{cancel.isPending ? "Cancelling" : "Cancel deploy"}</Button>}
      title="Cancel this deploy?"
      description="The deploy stops. What is live now does not change."
      confirmLabel="Cancel deploy"
      cancelLabel="Keep going"
      onConfirm={() => cancel.mutate()}
    />
  )
}
