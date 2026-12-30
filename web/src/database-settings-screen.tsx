import { useMutation } from "@tanstack/react-query"
import { Link, useNavigate } from "react-router-dom"

import { api } from "@/api"
import { ConfirmationAction } from "@/components/confirmation-action"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { DatabasePage, type DatabasePageData } from "@/database-page"
import { errorText, knownTime } from "@/lib/format"
import { servicePath, type ServicePlace, textLink } from "@/lib/links"
import type { ServiceDetail } from "@/lib/services"
import { useRefreshServices } from "@/project-queries"
import { useToast } from "@/toast-provider"

/** docs/ui-revamp-plan.md, screen 20. */
export function DatabaseSettingsScreen({ place }: { place: ServicePlace }) {
  return (
    <DatabasePage place={place} tab="Settings">
      {(data) => (
        <>
          <ConnectedApps {...data} />
          <Password {...data} />
          <DeleteDatabase {...data} />
        </>
      )}
    </DatabasePage>
  )
}

type Binding = NonNullable<ServiceDetail["database_bindings"]>[string][number]

const knownErrors: Record<string, string> = {
  database_operation_in_progress: "Another job runs now. Try again when it ends.",
  database_runtime_action_unavailable: "The database must run, and no other job can run with it.",
}

const explain = (error: Error) => knownErrors[error.message] ?? errorText(error)

/** Apps from before the internal URL could be copied. HostForge fills their variable by itself. */
function ConnectedApps({ project, place, environment, detail, instance }: DatabasePageData) {
  const toast = useToast()
  const refresh = useRefreshServices()
  const bindings = detail.database_bindings?.[instance.id] ?? []
  const appName = ({ consumer_service_id: id }: Binding) => project.services.find((service) => service.id === id)?.name ?? "A deleted app"
  const remove = useMutation({
    mutationFn: ({ id }: Binding) => api.deleteDatabaseBinding(id),
    onSuccess: async (_, binding) => { toast(`${appName(binding)} disconnected. Its running app keeps the URL until the next deploy.`); await refresh() },
    onError: (error) => toast(`Could not disconnect the app. ${explain(error)}`, { tone: "error", duration: 8000 }),
  })
  if (!bindings.length) return null
  return (
    <Tray title={`Connected apps in ${environment}`}>
      <ul className="divide-y">
        {bindings.map((binding) => (
          <li key={binding.id} className="flex items-center justify-between gap-4 px-3.5 py-1.5 text-body">
            <span className="min-w-0 wrap-anywhere"><Link to={servicePath({ ...place, serviceID: binding.consumer_service_id })} className={textLink}>{appName(binding)}</Link> gets the internal URL in <span className="font-mono text-small">{binding.variable_key}</span></span>
            <ConfirmationAction destructive title={`Disconnect ${appName(binding)}?`} description={`It loses ${binding.variable_key} with its next deploy. The data stays.`} confirmLabel="Disconnect" onConfirm={() => remove.mutate(binding)} trigger={<Button variant="ghost" aria-label={`Disconnect ${appName(binding)}`} disabled={remove.isPending} className="-mr-3 px-3">Disconnect</Button>} />
          </li>
        ))}
      </ul>
    </Tray>
  )
}

function Password({ project, environment, detail, instance, row, job }: DatabasePageData) {
  const toast = useToast()
  const refresh = useRefreshServices()
  const rotate = useMutation({
    mutationFn: () => api.rotateDatabaseCredentials(instance.id),
    onSuccess: refresh,
    onError: (error) => toast(`Could not change the password. ${explain(error)}`, { tone: "error", duration: 8000 }),
  })
  const users = (detail.database_bindings?.[instance.id] ?? []).map(({ consumer_service_id: id }) => project.services.find((service) => service.id === id)?.name).filter(Boolean)
  const after = users.length ? `Deploy ${new Intl.ListFormat("en").format(users as string[])} after it, or ${users.length === 1 ? "it loses" : "they lose"} the connection.` : ""
  const rotated = knownTime(detail.database_credentials?.[instance.id]?.rotated_at)
  return (
    <Tray title="Password">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-body">
        <p className="max-w-prose min-w-0 flex-1 basis-64">HostForge makes a new password. The old internal URL stops at once, so copy the new one to every app that uses it. {after}{rotated && ` Last changed on ${new Date(rotated).toLocaleString()}.`}</p>
        <ConfirmationAction title={`Change the password in ${environment}?`} description={`The internal URL changes, and the old one stops at once. ${after || "Copy the new one to every app that uses it."}`} confirmLabel="Change password" onConfirm={() => rotate.mutate()} trigger={<Button variant="outline" busy={rotate.isPending} disabled={row.state !== "running" || Boolean(job)}>Change password</Button>} />
      </div>
    </Tray>
  )
}

function DeleteDatabase({ project, place, service, detail, job }: DatabasePageData) {
  const toast = useToast()
  const navigate = useNavigate()
  const refresh = useRefreshServices()
  const remove = useMutation({
    mutationFn: () => api.deleteService(service.id, service.name),
    onSuccess: async () => {
      toast(`${service.name} deleted. You can restore it for seven days.`)
      navigate(servicePath(place))
      await refresh()
    },
    onError: (error) => toast(`Could not delete ${service.name}. ${explain(error)}`, { tone: "error", duration: 8000 }),
  })
  const names = project.environments.filter(({ id }) => detail.database_instances?.some((instance) => instance.environment_id === id && instance.status !== "deleted")).map(({ name }) => name)
  const places = new Intl.ListFormat("en").format(names)
  return (
    <Tray title="Delete">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-body">
        <p className="max-w-prose min-w-0 flex-1 basis-64">Deletes {service.name} in {places}. You can restore it for seven days. After that the data is gone, and HostForge cannot use its backups any more.</p>
        <ConfirmationAction destructive title={`Delete ${service.name}?`} description={`It stops in ${places} at once, and connected apps lose their data connection. You can restore it for seven days, then it is gone.`} confirmLabel="Delete database" confirmationText={service.name} onConfirm={() => remove.mutate()} trigger={<Button variant="destructive" busy={remove.isPending} disabled={Boolean(job)}>Delete database</Button>} />
      </div>
    </Tray>
  )
}
