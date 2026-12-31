import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ReactNode, useEffect, useMemo, useState } from "react"
import { Link, useNavigate } from "react-router-dom"

import { api, APIError, type DeploymentDTO, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { ArrowClockwiseIcon, ArrowSquareOutIcon } from "@/components/icons"
import { LogView } from "@/components/log-view"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { WebAddress } from "@/components/web-address"
import { CancelAction, RunningDeployment } from "@/deployment-parts"
import { parseEnvFile } from "@/env-file"
import { deploymentFailure, errorExcerpt, failureTitle, isRunning } from "@/lib/deployments"
import { errorText } from "@/lib/format"
import { newServicePath, serviceTabPath, textLink } from "@/lib/links"
import { useRefreshServices } from "@/project-queries"
import { useDeploymentLog } from "@/use-deployment-log"
import { EnvFileTray } from "@/variable-parts"

type SetupDeploymentProps = {
  id: string
  /** Puts the content on the page. The title follows the deploy. */
  children: (title: string, content: ReactNode, live: boolean) => ReactNode
}

/** The last step of the setup: the first deploy, until the app is live. */
export function SetupDeployment({ id, children }: SetupDeploymentProps) {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: queryKeys.deployment(id),
    queryFn: ({ signal }) => api.deployment(id, signal),
    refetchInterval: ({ state }) => state.data && isRunning(state.data.deployment) ? 2_000 : 15_000,
  })
  const deployment = query.data?.deployment
  const status = deployment?.status
  const steps = useQuery({ queryKey: [...queryKeys.deployment(id), "steps"], queryFn: ({ signal }) => api.deploymentSteps(id, signal), enabled: Boolean(deployment) })

  const { refetch: refetchSteps } = steps
  useEffect(() => {
    if (status === "SUCCESS") void queryClient.invalidateQueries({ queryKey: queryKeys.onboarding })
    // The last step can be saved just after the result.
    if (status === "FAILED") void refetchSteps()
  }, [status, queryClient, refetchSteps])

  if (!deployment) {
    const gone = query.error instanceof APIError && query.error.status === 404
    return children("Your first app", (
      <Tray title="Steps">
        {gone ? <EmptyState action={<Button asChild variant="outline"><Link to="/setup?step=app" replace>Choose a repository</Link></Button>}>This deployment does not exist any more.</EmptyState>
          : query.isError ? <LoadError what="the deployment" onRetry={() => void query.refetch()} /> : <LoadingRows label="Loading the deployment" />}
      </Tray>
    ), false)
  }

  const name = deployment.application_name || deployment.service_name || "Your app"
  switch (deployment.status) {
    case "SUCCESS": return children(`${name} is live`, <Live deployment={deployment} />, true)
    case "FAILED": return children(failureTitle(deployment, steps.data?.steps ?? []), <Stopped deployment={deployment} />, false)
    case "CANCELLED": return children("Deploy cancelled", <Stopped deployment={deployment} />, false)
    default: return children(`Deploying ${name}`, <Running deployment={deployment} />, false)
  }
}

function Running({ deployment }: { deployment: DeploymentDTO }) {
  const log = useDeploymentLog(deployment)
  return (
    <>
      <div className="-mt-2 flex flex-wrap items-center justify-between gap-3">
        <p className="text-body text-muted-foreground">You can leave this page. The deploy goes on.</p>
        <CancelAction deployment={deployment} />
      </div>
      <RunningDeployment deployment={deployment} title="Steps" />
      <Tray title="Log" aside={<span role="status">{log.note}</span>}>
        <LogView label="deployment log" lines={log.lines} fileName="deployment.log" empty="The first lines show here when the deploy starts." />
      </Tray>
    </>
  )
}

// What to do about it, and if new variables can help.
const advice: Record<string, { text: string; variables?: true }> = {
  clone_failed: { text: "Check on GitHub that HostForge can use this repository." },
  git_auth_prepare_failed: { text: "Check on GitHub that HostForge can use this repository." },
  invalid_root_directory: { text: "Check that the root folder is in the repository, and that it is not a link to another place." },
  railpack_build_failed: { text: "The lines below say why. A build can also stop when a variable is missing.", variables: true },
  pre_deploy_failed: { text: "The lines below say why. The command can have changed your database before it stopped. It can also stop when a variable is missing.", variables: true },
  run_container_failed: { text: "Many apps stop at the start when a variable is missing.", variables: true },
  health_check_failed: { text: "Your app must listen on the port in the variable PORT. It can also wait for a variable that is missing.", variables: true },
  compose_file_refused: { text: "The lines below say what to change in the file. Push the change, then try again." },
  compose_build_failed: { text: "The lines below say why. A build can also stop when a variable is missing.", variables: true },
  compose_start_failed: { text: "Many apps stop at the start when a variable is missing.", variables: true },
  compose_part_failed: { text: "Many apps stop at the start when a variable is missing.", variables: true },
  low_disk_space: { text: "Make space on the server, then try again." },
}

function Stopped({ deployment }: { deployment: DeploymentDTO }) {
  const navigate = useNavigate()
  const refresh = useRefreshServices()
  const log = useDeploymentLog(deployment)
  const excerpt = useMemo(() => errorExcerpt(log.lines), [log.lines])
  const [showsAll, setShowsAll] = useState(false)
  const [adds, setAdds] = useState(false)
  const [text, setText] = useState("")
  const variables = parseEnvFile(text)
  const failed = deployment.status === "FAILED"
  const fix = failed ? advice[deployment.error_message ?? ""] : undefined
  const { application_id: projectID = "", environment_id: environmentID, service_id: serviceID } = deployment

  const retry = useMutation({
    mutationFn: async () => {
      for (const entry of variables.entries) await api.upsertEnvironmentVariable(projectID, environmentID, { ...entry, service_id: serviceID })
      // A deploy that never got the code has no commit to deploy again.
      return deployment.commit_hash ? api.redeploy(deployment.id) : api.deploy(serviceID, environmentID)
    },
    onSuccess: async ({ deployment: next }) => {
      navigate(`/setup?deployment=${encodeURIComponent(next.id)}`, { replace: true })
      await refresh()
    },
  })
  const again = (
    <Button busy={retry.isPending} disabled={variables.errors.length > 0} onClick={() => retry.mutate()}>
      {!retry.isPending && <ArrowClockwiseIcon />}{variables.entries.length ? "Save and try again" : "Try again"}
    </Button>
  )

  return (
    <>
      {failed
        ? <Alert title={deploymentFailure(deployment)} action={!adds && (fix?.variables ? <Button onClick={() => setAdds(true)}>Add variables and try again</Button> : again)}>{fix?.text ?? "Nothing is live yet."}</Alert>
        : <Tray title="Next"><EmptyState action={again}>You cancelled this deploy. Nothing is live yet.</EmptyState></Tray>}
      {adds && (
        <EnvFileTray autoFocus title="Variables" text={text} onChange={setText} hint="Paste your .env file, or write one NAME=value on each line. Only this app gets them.">
          <div className="flex flex-wrap gap-2">{again}<Button variant="quiet" onClick={() => { setAdds(false); setText("") }}>Cancel</Button></div>
        </EnvFileTray>
      )}
      {retry.error && <p role="alert" className="text-body text-bad">Could not start again. {errorText(retry.error)}</p>}
      {log.lines.length > 0 && (
        <Tray title={showsAll ? "Log" : "Where it stopped"} aside={<button type="button" onClick={() => setShowsAll(!showsAll)} className={`${textLink} min-h-8`}>{showsAll ? "Show less" : "Show the full log"}</button>}>
          {showsAll
            ? <LogView label="deployment log" lines={log.lines} fileName="deployment.log" empty="This deploy wrote no log." />
            : <div className="p-3.5 font-mono text-small text-muted-foreground">{excerpt.map((line) => <div key={line.id} className={`whitespace-pre-wrap wrap-anywhere ${line.error ? "text-bad" : ""}`}>{line.text}</div>)}</div>}
        </Tray>
      )}
      <p className="text-body text-muted-foreground">
        Something else? <Link to={serviceTabPath({ projectID, environmentID, serviceID }, "settings")} className={textLink}>Change how it builds and starts</Link>, or <Link to="/setup?step=app" className={textLink}>choose another repository</Link>.
      </p>
    </>
  )
}

function Live({ deployment }: { deployment: DeploymentDTO }) {
  const webhook = useQuery({ queryKey: queryKeys.githubWebhook, queryFn: ({ signal }) => api.githubWebhook(signal) })
  const { public_url: url, application_id: projectID = "", environment_id: environmentID } = deployment

  return (
    <>
      <Tray title="Your app">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-3.5">
          {url ? <WebAddress url={url} copy className="text-clip whitespace-normal wrap-anywhere" /> : <p className="text-body text-muted-foreground">It runs, but it has no public address yet. Open its page to add one.</p>}
          <div className="flex flex-wrap gap-2">
            {url && <Button asChild><a href={url} target="_blank" rel="noreferrer"><ArrowSquareOutIcon />Open the app</a></Button>}
            <Button asChild variant={url ? "outline" : "default"}><Link to="/">Go to Overview</Link></Button>
          </div>
        </div>
        {webhook.data?.state === "reached" && <p className="border-t px-3.5 py-2.5 text-body">Every push to <span className="font-mono text-small">{deployment.branch}</span> now goes live by itself.</p>}
        {webhook.data?.state === "local" && <p className="border-t px-3.5 py-2.5 text-body text-muted-foreground">HostForge runs on your computer, where GitHub cannot reach it. A push does not deploy, so use the Deploy button.</p>}
      </Tray>
      {webhook.data?.state === "failed" && (
        <Alert tone="warning" title="A push does not deploy yet" action={<Button asChild variant="outline"><Link to="/settings/git">Open GitHub settings</Link></Button>}>
          GitHub cannot reach this server{webhook.data.reason ? `: ${webhook.data.reason}` : ""}. Your app works, and the Deploy button works too.
        </Alert>
      )}
      <Tray title="Next, if you want">
        <ul className="divide-y text-body">
          <Extra to={`${newServicePath(projectID, environmentID)}&type=database`} label="Add a database">PostgreSQL, MySQL, MongoDB, Redis and more.</Extra>
          <Extra to="/settings/address" label="Use your own domain">For this dashboard and your apps.</Extra>
        </ul>
      </Tray>
    </>
  )
}

function Extra({ to, label, children }: { to: string; label: string; children: string }) {
  return (
    <li className="flex min-h-14 flex-wrap items-center justify-between gap-x-6 gap-y-1 px-3.5 py-2">
      <Link to={to} className={textLink}>{label}</Link>
      <span className="text-muted-foreground">{children}</span>
    </li>
  )
}
