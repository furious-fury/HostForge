import { useMutation, useQuery } from "@tanstack/react-query"
import { type ReactElement, useEffect, useId, useRef, useState } from "react"
import { Navigate, useNavigate } from "react-router-dom"

import { api, type DatabaseInstanceDTO, type DatabaseOperationDTO, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { ConfirmationAction } from "@/components/confirmation-action"
import { Steps } from "@/components/steps"
import { EmptyState } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { databaseJobTitle, databaseJobs, deleteProgress, usedSpace } from "@/lib/databases"
import { errorText, formatSize } from "@/lib/format"
import { projectPath, servicePath, type ServicePlace } from "@/lib/links"
import type { ProjectDetail, ServiceDetail } from "@/lib/services"
import { backupsQuery, useRefreshServices } from "@/project-queries"
import { useToast } from "@/toast-provider"

const list = new Intl.ListFormat("en")

const knownErrors: Record<string, string> = {
  database_delete_in_progress: "It is being deleted already.",
  database_last_backup_unavailable: "The server cannot make a last backup now. The database must run in every environment.",
  database_transfer_rate_limited: "The server already made many backups this hour, so it cannot make the last one now.",
}

type DeleteDatabaseProps = {
  project: ProjectDetail
  place: ServicePlace
  detail: ServiceDetail
  trigger: ReactElement<{ busy?: boolean }>
  /** The answer that the dialog starts with. */
  startWithBackup?: boolean
}

/** A delete is final and frees the space at once, so the dialog says what goes and offers a last backup. */
export function DeleteDatabase({ project, place, detail, trigger, startWithBackup = true }: DeleteDatabaseProps) {
  const { service } = detail
  const toast = useToast()
  const navigate = useNavigate()
  const refresh = useRefreshServices()
  const switchID = useId()
  const [open, setOpen] = useState(false)
  const [wantsBackup, setWantsBackup] = useState(startWithBackup)
  const instances = detail.database_instances ?? []
  const nameOf = ({ environment_id: id }: DatabaseInstanceDTO) => project.environments.find((environment) => environment.id === id)?.name ?? "another environment"
  // A database that never ran has no data to keep.
  const withData = instances.filter((instance) => instance.docker_container_id || instance.desired_state === "deleted")
  const notRunning = withData.filter(({ status, desired_state }) => status !== "healthy" || desired_state !== "running")

  const places = useQuery({ queryKey: queryKeys.backupDestinations, queryFn: ({ signal }) => api.backupDestinations(signal), enabled: open })
  const users = useQuery({ queryKey: ["services", service.id, "apps"], queryFn: ({ signal }) => api.databaseUsers(service.id, signal), enabled: open })
  const hasStorage = Boolean(places.data?.destinations.length)
  const canBackUp = hasStorage && withData.length > 0 && !notRunning.length
  const lastBackup = canBackUp && wantsBackup

  const remove = useMutation({
    mutationFn: () => api.deleteDatabase(service.id, { confirmation: service.name, last_backup: lastBackup }),
    onSuccess: async () => { navigate(servicePath(place)); await refresh() },
    onError: (error) => toast(`Nothing is deleted. ${knownErrors[error.message] ?? errorText(error)}`, { tone: "error", duration: 8000 }),
  })
  const stop = useMutation({
    mutationFn: () => Promise.all(instances.filter(({ status }) => status === "healthy").map(({ id }) => api.databaseRuntimeAction(id, "stop"))),
    onSuccess: async () => { toast(`${service.name} stops. Its data stays.`); await refresh() },
    onError: (error) => toast(`Could not stop ${service.name}. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })

  const space = usedSpace(instances)
  const environments = list.format(instances.map(nameOf))
  const apps = users.data?.apps ?? []
  const appNames = list.format([...new Set(apps.map((app) => app.application_id === project.application.id ? app.service_name : `${app.service_name} (${app.application_name})`))])

  return (
    <ConfirmationAction
      destructive
      title={`Delete ${service.name}?`}
      description={`It stops in ${environments}, and its data is gone at once.`}
      confirmLabel={space ? `Delete and free ${formatSize(space)}` : "Delete database"}
      confirmationText={service.name}
      valid={!places.isLoading}
      onOpen={() => { setOpen(true); setWantsBackup(startWithBackup) }}
      onConfirm={() => remove.mutate()}
      trigger={<trigger.type {...trigger.props} busy={remove.isPending || stop.isPending} />}
    >
      {(close) => (
        <div className="flex flex-col gap-4 text-body">
          <dl className="flex flex-col gap-1.5 rounded-card border px-3.5 py-2.5">
            {instances.map((instance) => <Line key={instance.id} label={nameOf(instance)} value={instance.storage_used_bytes ? formatSize(instance.storage_used_bytes) : "Not measured yet"} />)}
            {instances.length > 1 && space !== undefined && <Line strong label="You get back" value={formatSize(space)} />}
          </dl>
          {apps.length > 0 && <p><span className="font-semibold">{appNames}</span> {new Set(apps.map((app) => app.service_id)).size === 1 ? "uses this database and stops working without it." : "use this database and stop working without it."}</p>}
          {users.isError && <p>HostForge could not check which apps use this database.</p>}
          {places.data && (canBackUp
            ? (
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-4">
                  <label htmlFor={switchID} className="font-semibold">Make a last backup first</label>
                  <Switch id={switchID} aria-describedby={`${switchID}-hint`} checked={wantsBackup} onCheckedChange={setWantsBackup} />
                </div>
                <p id={`${switchID}-hint`} className={lastBackup ? "text-small text-muted-foreground" : "text-small text-bad"}>
                  {lastBackup ? "It stays in your backup storage for 30 days or more, and you can make a new database from it. If the backup fails, nothing is deleted." : "Nobody can bring back the data that is newer than your last backup."}
                </p>
              </div>
            )
            : withData.length > 0 && (
              <p className="font-medium text-bad">
                {hasStorage
                  ? `It does not run in ${list.format(notRunning.map(nameOf))}, so HostForge cannot make a last backup. Nobody can bring back the data that is newer than your last backup.`
                  : "You have no backup storage, so nothing can bring this data back."}
              </p>
            ))}
          {places.isError && <p className="font-medium text-bad">HostForge could not check your backup storage, so it makes no last backup.</p>}
          {instances.some(({ status }) => status === "healthy") && (
            <p className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-muted-foreground">
              <span>Stopping it keeps the data, and its space.</span>
              <Button variant="quiet" onClick={() => { close(); stop.mutate() }}>Stop it instead</Button>
            </p>
          )}
        </div>
      )}
    </ConfirmationAction>
  )
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return <div className={strong ? "flex justify-between gap-4 border-t pt-1.5 font-semibold" : "flex justify-between gap-4"}><dt>{label}</dt><dd className="font-mono">{value}</dd></div>
}

/** The steps of a delete that runs now. */
export function DeleteProgress({ job, instanceID }: { job: DatabaseOperationDTO; instanceID?: string }) {
  const { data } = useQuery({ ...backupsQuery(instanceID ?? ""), enabled: Boolean(instanceID) })
  const lastBackup = Boolean(data?.backups.some(({ delete_operation_id: id }) => id === job.id))
  return (
    <Tray running title={databaseJobTitle(job)}>
      <div className="flex flex-col gap-3 p-3.5">
        <Steps steps={deleteProgress(job.progress_step, lastBackup)} />
        <p className="text-small text-muted-foreground">It continues when you leave this page.</p>
      </div>
    </Tray>
  )
}

function lastDelete(detail: ServiceDetail) {
  return databaseJobs(detail.database_operations ?? [], "").find(({ operation_type }) => operation_type === "delete")
}

const alertHours = 24

/** The last backup failed, so the database still runs. */
export function StoppedDelete(props: Pick<DeleteDatabaseProps, "project" | "place" | "detail">) {
  const { service } = props.detail
  const job = lastDelete(props.detail)
  const [openedAt] = useState(() => Date.now())
  const [closed, setClosed] = useState<string>()
  if (job?.status !== "failed" || closed === job.id || openedAt - Date.parse(job.updated_at) > alertHours * 3_600_000) return null
  const backupFailed = job.error_code === "database_last_backup_failed"
  return (
    <Alert
      title={backupFailed ? `The last backup failed, so ${service.name} is not deleted` : `${service.name} is not deleted`}
      action={(
        <span className="flex flex-wrap gap-2">
          <DeleteDatabase {...props} trigger={<Button variant="outline">Try again</Button>} />
          {backupFailed && <DeleteDatabase {...props} startWithBackup={false} trigger={<Button variant="outline">Delete without a backup</Button>} />}
          <Button variant="quiet" onClick={() => setClosed(job.id)}>Keep it</Button>
        </span>
      )}
    >
      It still runs, and all data is there.{job.error_message && ` The reason: ${job.error_message}`}
    </Alert>
  )
}

/** The database is out of use, but its data could not go. There is no way back, so this only goes on. */
export function UnfinishedDelete({ detail }: { detail: ServiceDetail }) {
  const { service } = detail
  const toast = useToast()
  const refresh = useRefreshServices()
  const job = lastDelete(detail)
  const again = useMutation({
    mutationFn: () => api.deleteDatabase(service.id, { confirmation: service.name, last_backup: false }),
    onSuccess: refresh,
    onError: (error) => toast(`Could not delete ${service.name}. ${knownErrors[error.message] ?? errorText(error)}`, { tone: "error", duration: 8000 }),
  })
  return (
    <Tray title="Not deleted completely">
      <EmptyState action={<Button busy={again.isPending} onClick={() => again.mutate()}>Finish the delete</Button>}>
        The delete stopped halfway, so {service.name} does not run any more, but it can still use space.{job?.error_message && ` The reason: ${job.error_message}`}
      </EmptyState>
    </Tray>
  )
}

/** The page of a database that went away while it was open. */
export function DatabaseGone({ detail, place }: { detail: ServiceDetail; place: ServicePlace }) {
  const toast = useToast()
  const refresh = useRefreshServices()
  const { name } = detail.service
  const space = usedSpace(detail.database_instances ?? [])
  const said = useRef(false)
  useEffect(() => {
    if (said.current) return
    said.current = true
    toast(`${name} is gone.${space ? ` ${formatSize(space)} is free again.` : ""}`)
    void refresh()
    // Once, when the page notices it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return <Navigate replace to={projectPath(place)} />
}
