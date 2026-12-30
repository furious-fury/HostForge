import { useMutation } from "@tanstack/react-query"
import type { ComponentProps, ReactElement } from "react"
import { useNavigate } from "react-router-dom"

import { api } from "@/api"
import { ConfirmationAction } from "@/components/confirmation-action"
import { DeployIcon } from "@/components/icons"
import type { Button } from "@/components/ui/button"
import { errorText } from "@/lib/format"
import { deploymentPath } from "@/lib/links"
import { isDeploying, type ServiceRow } from "@/lib/services"
import { useRefreshServices } from "@/project-queries"
import { useToast } from "@/toast-provider"

type Trigger = ReactElement<ComponentProps<typeof Button>>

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

/** Stops an app. */
export function StopAction({ row, trigger }: { row: ServiceRow; trigger: Trigger }) {
  const toast = useToast()
  const refresh = useRefreshServices()
  const place = `${row.service}, ${row.environment}`
  const action = useMutation({
    mutationFn: () => api.stopService(row.serviceID, row.environmentID),
    onSuccess: async () => { toast(`${place}: stopped.`); await refresh() },
    onError: (error) => toast(`Could not stop ${place}. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })
  return (
    <ConfirmationAction
      trigger={<trigger.type {...trigger.props} busy={action.isPending} />}
      title={`Stop ${row.service} in ${row.environment}?`}
      description="Nobody can reach the app until you start it or deploy it again."
      confirmLabel="Stop"
      onConfirm={() => action.mutate()}
    />
  )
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
