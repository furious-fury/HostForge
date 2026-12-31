import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "react-router-dom"

import { api, type BackupDestinationDTO, type DatabaseBackupDTO, type DatabaseBackupPolicyDTO, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { ConfirmationAction } from "@/components/confirmation-action"
import { DataTable } from "@/components/data-table"
import { Facts } from "@/components/facts"
import { TrashIcon } from "@/components/icons"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { When } from "@/components/when"
import { backupReasons, BackupSchedule } from "@/backup-schedule-form"
import { DatabasePage, type DatabasePageData } from "@/database-page"
import { scheduleText } from "@/lib/backup-schedule"
import { backupPill } from "@/lib/databases"
import { errorText, formatSize, knownTime } from "@/lib/format"
import { servicePath, type ServicePlace } from "@/lib/links"
import { backupsQuery, useRefreshServices } from "@/project-queries"
import { useToast } from "@/toast-provider"

/** docs/ui-revamp-plan.md, screen 20. */
export function DatabaseBackupsScreen({ place }: { place: ServicePlace }) {
  return <DatabasePage place={place} tab="Backups">{(data) => <Backups key={data.instance.id} {...data} />}</DatabasePage>
}

const knownErrors: Record<string, string> = {
  backup_schedule_invalid: "This schedule or time zone does not work. Check that its date exists.",
  database_transfer_rate_limited: "The server already made many backups and restores this hour. Try again later.",
  database_backup_unavailable: "The database must run, and no other job can run with it.",
  database_backup_delete_unavailable: "A restore uses this backup now. Delete it when that is done.",
  database_backup_object_delete_failed: "The bucket did not delete the file. Check its keys on the Backups page.",
  database_restore_job_runs: "A scheduled job of an app that uses this database runs now. Wait until it ends, or stop it on the Jobs page.",
  database_restore_target_creation_failed: "The server could not make the new database. It can be out of free CPU or memory.",
}

const policyKey = (instanceID: string) => ["database-backup-policy", instanceID]

const explain = (error: Error) => knownErrors[error.message] ?? errorText(error)

function Backups(data: DatabasePageData) {
  const { instance } = data
  const policy = useQuery({ queryKey: policyKey(instance.id), queryFn: ({ signal }) => api.databaseBackupPolicy(instance.id, signal), refetchInterval: 60_000 })
  const destinations = useQuery({ queryKey: queryKeys.backupDestinations, queryFn: ({ signal }) => api.backupDestinations(signal) })
  const queries = [policy, destinations]
  if (!policy.data || !destinations.data) {
    return (
      <Tray title="Backups">
        {queries.some((query) => query.isError && !query.data)
          ? <LoadError what="the backup settings" onRetry={() => queries.forEach((query) => query.isError && void query.refetch())} />
          : <LoadingRows label="Loading the backups" />}
      </Tray>
    )
  }

  const saved = policy.data.policy
  const places = destinations.data.destinations
  return (
    <>
      {places.length > 0 && !saved?.enabled && <Alert tone="warning" title="No automatic backups">If this server breaks, the data is gone. Turn on the schedule below.</Alert>}
      <Summary {...data} policy={saved} places={places} />
      {places.length > 0 && <BackupSchedule saved={saved} places={places} save={(input) => api.saveDatabaseBackupPolicy(instance.id, input)} queryKey={policyKey(instance.id)} explain={explain} />}
      <BackupList {...data} />
    </>
  )
}

type SummaryProps = DatabasePageData & { policy: DatabaseBackupPolicyDTO | null; places: BackupDestinationDTO[] }

function Summary({ instance, row, policy, places }: SummaryProps) {
  const toast = useToast()
  const refresh = useRefreshServices()
  const queryClient = useQueryClient()
  const start = useMutation({
    mutationFn: () => api.createDatabaseBackup(instance.id),
    onSuccess: async () => { await Promise.all([queryClient.invalidateQueries({ queryKey: ["database-backups", instance.id] }), refresh()]) },
    onError: (error) => toast(`Could not start the backup. ${explain(error)}`, { tone: "error", duration: 8000 }),
  })
  if (!places.length) {
    return (
      <Tray title="Backups">
        <EmptyState action={<Button asChild><Link to="/backups/storage/new">Add a bucket</Link></Button>}>
          There is no place for backups yet. Add a bucket from Cloudflare R2 or any S3 storage, so the data survives when this server breaks.
        </EmptyState>
      </Tray>
    )
  }
  const next = policy?.enabled ? knownTime(policy.next_scheduled_at) : undefined
  const why = !policy ? "Save the schedule first, so the backup knows where to go." : row.state !== "running" ? "The database must run to make a backup." : undefined
  return (
    <Tray title="Backups">
      <Facts
        items={[
          { label: "Next backup", mono: Boolean(next), value: next ? new Date(next).toLocaleString() : "Not planned" },
          { label: "Schedule", value: policy?.enabled ? `${scheduleText(policy.schedule)} (${policy.timezone})` : "Off" },
          { label: "Kept for", value: policy ? `${policy.retention_days} days` : "Not set" },
          { label: "Goes to", value: places.find(({ id }) => id === policy?.destination_id)?.name ?? "Not set" },
        ]}
      />
      <div className="flex flex-wrap items-center gap-3 border-t p-3.5">
        <Button busy={start.isPending} disabled={Boolean(why)} onClick={() => start.mutate()}>Back up now</Button>
        {why && <p className="text-small text-muted-foreground">{why}</p>}
      </div>
    </Tray>
  )
}

function BackupList({ place, service, environment, instance, row, job }: DatabasePageData) {
  const toast = useToast()
  const navigate = useNavigate()
  const refresh = useRefreshServices()
  const queryClient = useQueryClient()
  const query = useQuery(backupsQuery(instance.id))
  const refreshAll = () => Promise.all([queryClient.invalidateQueries({ queryKey: ["database-backups", instance.id] }), refresh()])
  const failed = (what: string) => (error: Error) => toast(`Could not ${what}. ${explain(error)}`, { tone: "error", duration: 8000 })
  const copy = useMutation({
    mutationFn: (id: string) => api.restoreDatabaseBackup(id, { mode: "new_service" }),
    onSuccess: async ({ target_instance: target }) => {
      toast("The copy is on its way.")
      if (target) navigate(servicePath({ ...place, environmentID: target.environment_id, serviceID: target.service_id }))
      await refreshAll()
    },
    onError: failed("restore a copy"),
  })
  const replace = useMutation({
    mutationFn: (id: string) => api.restoreDatabaseBackup(id, { mode: "replace_current", target_instance_id: instance.id, confirmation: service.name }),
    onSuccess: async () => { toast("The restore starts after a new backup of the data you have now."); await refreshAll() },
    onError: failed("replace the data"),
  })
  const remove = useMutation({ mutationFn: api.deleteDatabaseBackup, onSuccess: async () => { toast("Backup deleted."); await refreshAll() }, onError: failed("delete this backup") })
  const busy = copy.isPending || replace.isPending || remove.isPending || Boolean(job)
  const when = (backup: DatabaseBackupDTO) => new Date(backup.created_at).toLocaleString()

  const columns = [
    { label: "Made", render: (backup: DatabaseBackupDTO) => <span className="font-mono text-small"><When at={backup.created_at} /></span> },
    { label: "Result", render: (backup: DatabaseBackupDTO) => <><Status tone={backupPill(backup.status).tone}>{backupPill(backup.status).label}</Status>{backup.status === "failed" && backup.error_code && <span className="mt-1 block text-small">{errorText(new Error(backup.error_code))}</span>}</> },
    { label: "Why", render: (backup: DatabaseBackupDTO) => backup.delete_operation_id ? "Before a delete" : backupReasons[backup.trigger_kind] },
    { label: "Size", mono: true, render: (backup: DatabaseBackupDTO) => backup.status === "success" ? formatSize(backup.compressed_size) : "None" },
    { label: "Actions", render: (backup: DatabaseBackupDTO) => (
      <span className="flex flex-wrap justify-end md:-mx-3 md:-my-1.5 md:flex-nowrap md:justify-start">
        {backup.status === "success" && (
          <>
            <ConfirmationAction title="Restore as a copy?" description={`HostForge makes a new database in ${environment} with the data from ${when(backup)}. ${service.name} does not change.`} confirmLabel="Make the copy" onConfirm={() => copy.mutate(backup.id)} trigger={<Button variant="ghost" disabled={busy} className="px-3">Restore as copy</Button>} />
            <ConfirmationAction destructive title={`Replace the data of ${service.name}?`} description={`The data in ${environment} goes back to ${when(backup)}. HostForge makes a backup of the data you have now first, and the apps that use it stop while it works.`} confirmLabel="Replace the data" confirmationText={service.name} onConfirm={() => replace.mutate(backup.id)} trigger={<Button variant="ghost" disabled={busy || row.state !== "running"} className="px-3">Replace data</Button>} />
          </>
        )}
        {["success", "failed", "cancelled"].includes(backup.status) && <ConfirmationAction destructive title="Delete this backup?" description={backup.status === "success" ? "Its file in the bucket is gone, and nobody can get it back." : "It has no data. Only this line goes away."} confirmLabel="Delete" onConfirm={() => remove.mutate(backup.id)} trigger={<Button variant="ghost" size="icon" title="Delete" aria-label={`Delete the backup of ${when(backup)}`} disabled={busy}><TrashIcon /></Button>} />}
      </span>
    ) },
  ]

  const backups = query.data?.backups
  return (
    <Tray title="All backups" aside={backups && backups.length >= 50 ? "newest 50" : undefined}>
      {!backups
        ? query.isError ? <LoadError what="the backups" onRetry={() => void query.refetch()} /> : <LoadingRows label="Loading the backups" />
        : backups.length === 0
          ? <EmptyState>No backup yet. A backup shows here when it starts.</EmptyState>
          : <DataTable label="All backups" columns={columns} rows={backups} rowKey={({ id }) => id} />}
    </Tray>
  )
}
