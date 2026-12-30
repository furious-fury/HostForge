import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useState } from "react"
import { Link, useNavigate } from "react-router-dom"

import { api, type BackupDestinationDTO, type DatabaseBackupDTO, type DatabaseBackupPolicyDTO, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { AppSelect } from "@/components/app-select"
import { ConfirmationAction } from "@/components/confirmation-action"
import { DataTable } from "@/components/data-table"
import { Facts } from "@/components/facts"
import { Field } from "@/components/field"
import { TrashIcon } from "@/components/icons"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { When } from "@/components/when"
import { DatabasePage, type DatabasePageData } from "@/database-page"
import { type BackupTimes, readSchedule, scheduleText, weekdays, writeSchedule } from "@/lib/backup-schedule"
import { backupPill } from "@/lib/databases"
import { errorText, formatSize, knownTime } from "@/lib/format"
import { servicePath, type ServicePlace } from "@/lib/links"
import { backupsQuery, useRefreshServices } from "@/project-queries"
import { SaveRow } from "@/save-row"
import { useToast } from "@/toast-provider"

/** docs/ui-revamp-plan.md, screen 20. */
export function DatabaseBackupsScreen({ place }: { place: ServicePlace }) {
  return <DatabasePage place={place} tab="Backups">{(data) => <Backups key={data.instance.id} {...data} />}</DatabasePage>
}

const knownErrors: Record<string, string> = {
  backup_schedule_invalid: "The server does not understand this schedule or time zone.",
  database_transfer_rate_limited: "The server already made many backups and restores this hour. Try again later.",
  database_backup_unavailable: "The database must run, and no other job can run with it.",
  database_backup_delete_unavailable: "A restore needs this backup, so it stays.",
  database_backup_object_delete_failed: "The backup storage did not delete the file. Check its keys on the Backups page.",
  database_restore_target_creation_failed: "The server could not make the new database. It can be out of free CPU or memory.",
}

const explain = (error: Error) => knownErrors[error.message] ?? errorText(error)

function Backups(data: DatabasePageData) {
  const { instance } = data
  const policy = useQuery({ queryKey: ["database-backup-policy", instance.id], queryFn: ({ signal }) => api.databaseBackupPolicy(instance.id, signal), refetchInterval: 60_000 })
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
      {places.length > 0 && <Schedule instanceID={instance.id} policy={saved} places={places} />}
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
        <EmptyState action={<Button asChild><Link to="/backups/storage/new">Add backup storage</Link></Button>}>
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

const timeZones = ["UTC", ...(Intl.supportedValuesOf?.("timeZone") ?? []).filter((zone) => zone !== "UTC")]

const choices = [
  { value: "6h", label: "Every 6 hours" },
  { value: "day", label: "Every day" },
  { value: "week", label: "Every week" },
  { value: "cron", label: "My own cron schedule" },
]

const newPolicy = { enabled: false, schedule: "0 2 * * *", timezone: "UTC", retention_days: 30 }

type Draft = { enabled: boolean; times: BackupTimes; timezone: string; days: string; place: string }

function Schedule({ instanceID, policy, places }: { instanceID: string; policy: DatabaseBackupPolicyDTO | null; places: BackupDestinationDTO[] }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [changes, setChanges] = useState<Partial<Draft>>({})
  const current = policy ?? newPolicy
  const start: Draft = { enabled: current.enabled, times: readSchedule(current.schedule), timezone: current.timezone, days: String(current.retention_days), place: policy?.destination_id || places[0].id }
  const draft = { ...start, ...changes }
  const { times } = draft
  const set = (change: Partial<Draft>) => setChanges({ ...changes, ...change })
  const setTimes = (change: Partial<BackupTimes>) => set({ times: { ...times, ...change } })
  const days = Number(draft.days)
  const daysError = Number.isInteger(days) && days >= 1 && days <= 3650 ? undefined : "Use a number from 1 to 3650."
  const input = { enabled: draft.enabled, schedule: writeSchedule(times), timezone: draft.timezone, retention_days: days, destination_id: draft.place }
  const changed = (Object.keys(input) as Array<keyof typeof input>).some((key) => input[key] !== { ...current, destination_id: start.place }[key])
  const save = useMutation({
    mutationFn: () => api.saveDatabaseBackupPolicy(instanceID, input),
    onSuccess: async () => {
      toast("Backup schedule saved.")
      await queryClient.invalidateQueries({ queryKey: ["database-backup-policy", instanceID] })
      setChanges({})
    },
  })
  const option = (label: string, select: React.ReactNode) => <div className="flex min-w-0 flex-col gap-1.5"><p className="text-body font-semibold">{label}</p>{select}</div>

  return (
    <Tray title="Schedule">
      <form onSubmit={(event: FormEvent) => { event.preventDefault(); save.mutate() }}>
        <div className="grid items-start gap-4 p-3.5 md:grid-cols-2">
          <div className="md:col-span-2">
            <Field label="Automatic backups" hint={draft.enabled ? undefined : "You make every backup by hand."}>
              {(control) => <Switch {...control} checked={draft.enabled} onCheckedChange={(enabled) => set({ enabled })} />}
            </Field>
          </div>
          {draft.enabled && (
            <>
              {option("How often", <AppSelect aria-label="How often" options={choices} value={times.every} onValueChange={(every) => setTimes({ every: every as BackupTimes["every"], cron: writeSchedule(times) })} className="w-full" />)}
              {times.every === "week" && option("Day", <AppSelect aria-label="Day" options={weekdays.map((label, day) => ({ value: String(day), label }))} value={times.weekday} onValueChange={(weekday) => setTimes({ weekday })} className="w-full" />)}
              {(times.every === "day" || times.every === "week") && <Field label="Time">{(control) => <Input {...control} type="time" required value={times.time} onChange={(event) => setTimes({ time: event.target.value })} className="font-mono" />}</Field>}
              {times.every === "cron" && <Field label="Cron schedule" hint="Minute, hour, day of the month, month and day of the week.">{(control) => <Input {...control} value={times.cron} onChange={(event) => setTimes({ cron: event.target.value })} placeholder="0 2 * * *" autoComplete="off" spellCheck={false} className="font-mono" />}</Field>}
              {option("Time zone", <AppSelect searchable aria-label="Time zone" options={timeZones.includes(draft.timezone) ? timeZones : [draft.timezone, ...timeZones]} value={draft.timezone} onValueChange={(timezone) => set({ timezone })} searchPlaceholder="Find a time zone" emptyMessage="No time zone has this name." className="w-full" />)}
            </>
          )}
          <Field label="Keep for (days)" error={daysError}>{(control) => <Input {...control} inputMode="numeric" value={draft.days} onChange={(event) => set({ days: event.target.value })} className="font-mono" />}</Field>
          {option("Goes to", <AppSelect aria-label="Goes to" options={places.map(({ id, name }) => ({ value: id, label: name }))} value={draft.place} onValueChange={(value) => set({ place: value })} className="w-full" />)}
        </div>
        <SaveRow
          busy={save.isPending}
          changed={changed || !policy}
          valid={!daysError && (times.every !== "cron" || Boolean(times.cron.trim())) && Boolean(times.time)}
          error={save.error && explain(save.error)}
          onReset={() => { save.reset(); setChanges({}) }}
        />
      </form>
    </Tray>
  )
}

const reasons: Record<DatabaseBackupDTO["trigger_kind"], string> = { manual: "By hand", scheduled: "Schedule", safety: "Before a restore" }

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
    { label: "Why", render: (backup: DatabaseBackupDTO) => backup.delete_operation_id ? "Before a delete" : reasons[backup.trigger_kind] },
    { label: "Size", mono: true, render: (backup: DatabaseBackupDTO) => backup.status === "success" ? formatSize(backup.compressed_size) : "None" },
    { label: "Actions", render: (backup: DatabaseBackupDTO) => (
      <span className="flex flex-wrap justify-end md:-mx-3 md:-my-1.5 md:flex-nowrap md:justify-start">
        {backup.status === "success" && (
          <>
            <ConfirmationAction title="Restore as a copy?" description={`HostForge makes a new database in ${environment} with the data from ${when(backup)}. ${service.name} does not change.`} confirmLabel="Make the copy" onConfirm={() => copy.mutate(backup.id)} trigger={<Button variant="ghost" disabled={busy} className="px-3">Restore as copy</Button>} />
            <ConfirmationAction destructive title={`Replace the data of ${service.name}?`} description={`The data in ${environment} goes back to ${when(backup)}. HostForge makes a backup of the data you have now first, and connected apps stop while it works.`} confirmLabel="Replace the data" confirmationText={service.name} onConfirm={() => replace.mutate(backup.id)} trigger={<Button variant="ghost" disabled={busy || row.state !== "running"} className="px-3">Replace data</Button>} />
          </>
        )}
        {["success", "failed", "cancelled"].includes(backup.status) && <ConfirmationAction destructive title="Delete this backup?" description={backup.status === "success" ? "Its file in the backup storage is gone, and nobody can get it back." : "It has no data. Only this line goes away."} confirmLabel="Delete" onConfirm={() => remove.mutate(backup.id)} trigger={<Button variant="ghost" size="icon" title="Delete" aria-label={`Delete the backup of ${when(backup)}`} disabled={busy}><TrashIcon /></Button>} />}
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
