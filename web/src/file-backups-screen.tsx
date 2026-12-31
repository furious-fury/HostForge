import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { Link } from "react-router-dom"

import { api, type BackupDestinationDTO, type FileBackupDTO, type FileBackupScheduleDTO, fileBackupDownloadURL, type FileFolderDTO, type FileRestoreDTO, queryKeys } from "@/api"
import { backupReasons, BackupSchedule } from "@/backup-schedule-form"
import { Alert } from "@/components/alert"
import { ConfirmationAction } from "@/components/confirmation-action"
import { DataTable } from "@/components/data-table"
import { Facts } from "@/components/facts"
import { TrashIcon } from "@/components/icons"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Steps } from "@/components/steps"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { When } from "@/components/when"
import { readSchedule } from "@/lib/backup-schedule"
import { backupPill } from "@/lib/databases"
import { fileBackupProblem, filesSize, restoreProgress, spaceForBackups } from "@/lib/file-backups"
import { errorText, formatSize, knownTime } from "@/lib/format"
import { type ServicePlace, serviceTabPath } from "@/lib/links"
import { ServicePage, type ServicePageData } from "@/service-page"
import { useToast } from "@/toast-provider"

/** docs/ui-revamp-plan.md, screen 30. */
export function FileBackupsScreen({ place }: { place: ServicePlace }) {
  return <ServicePage place={place} tab="Backups">{(data) => <FileBackups key={data.place.environmentID} {...data} />}</ServicePage>
}

const isWorking = ({ status }: { status: string }) => ["queued", "running", "deleting"].includes(status)
const explain = (error: Error) => fileBackupProblem(error.message) ?? errorText(error)
const localTime = (value: string) => new Date(value).toLocaleString()

function FileBackups({ place, service }: ServicePageData) {
  const { serviceID, environmentID } = place
  const files = useQuery({
    queryKey: queryKeys.appFileBackups(serviceID, environmentID),
    queryFn: ({ signal }) => api.appFileBackups(serviceID, environmentID, signal),
    refetchInterval: ({ state: { data } }) => data?.backups.some(isWorking) || (data?.last_restore && isWorking(data.last_restore)) ? 2_000 : 60_000,
  })
  const destinations = useQuery({ queryKey: queryKeys.backupDestinations, queryFn: ({ signal }) => api.backupDestinations(signal) })
  const queries = [files, destinations]
  if (!files.data || !destinations.data) {
    return (
      <Tray title="File backups">
        {queries.some((query) => query.isError && !query.data)
          ? <LoadError what="the backups" onRetry={() => queries.forEach((query) => query.isError && void query.refetch())} />
          : <LoadingRows label="Loading the backups" />}
      </Tray>
    )
  }

  const { schedule, folders, backups, last_restore: restore } = files.data
  const places = destinations.data.destinations
  const restoring = Boolean(restore && isWorking(restore))
  const busy = restoring || backups.some(isWorking)
  const canBackUp = places.length > 0 && folders.length > 0
  return (
    <>
      {canBackUp && !schedule?.enabled && <Alert tone="warning" title="No automatic backups">A file that is deleted or damaged cannot come back. Turn on the schedule below.</Alert>}
      {restore && <LastRestore restore={restore} />}
      <Summary place={place} compose={service.runtime === "compose"} schedule={schedule} folders={folders} places={places} busy={busy} />
      {canBackUp && (
        <BackupSchedule saved={schedule} places={places} save={(input) => api.saveFileBackupSchedule(serviceID, environmentID, input)} queryKey={queryKeys.fileBackups} explain={explain}>
          {(input) => {
            const space = spaceForBackups(input.schedule, input.retention_days, filesSize(folders))
            return `Every backup is a full copy. ${space ? `The bucket keeps ${space}, with the files you have now.` : "How many the bucket keeps depends on your cron schedule."}`
          }}
        </BackupSchedule>
      )}
      {(canBackUp || backups.length > 0) && <BackupList serviceName={service.name} backups={backups} folders={folders} busy={busy} />}
    </>
  )
}

function LastRestore({ restore }: { restore: FileRestoreDTO }) {
  if (isWorking(restore)) return <Tray running title="Replacing the files" aside={`with ${localTime(restore.backup_created_at)}`}><div className="p-3.5"><Steps steps={restoreProgress(restore)} /></div></Tray>
  if (restore.status !== "failed") return null
  return <Alert title="The files were not replaced">{fileBackupProblem(restore.error_code ?? "") ?? "The server did not say why. Look at its log."} This was <When at={restore.created_at} />.</Alert>
}

type SummaryProps = { place: ServicePlace; compose: boolean; schedule: FileBackupScheduleDTO | null; folders: readonly FileFolderDTO[]; places: readonly BackupDestinationDTO[]; busy: boolean }

function Summary({ place, compose, schedule, folders, places, busy }: SummaryProps) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const start = useMutation({
    mutationFn: () => api.createFileBackup(place.serviceID, place.environmentID),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.fileBackups }),
    onError: (error) => toast(`Could not start the backup. ${explain(error)}`, { tone: "error", duration: 8000 }),
  })
  if (compose || !folders.length) {
    return (
      <Tray title="File backups">
        <EmptyState action={<Button asChild variant="outline"><Link to={serviceTabPath(place, "settings")}>Open Settings</Link></Button>}>
          {compose
            ? "HostForge cannot back up the files of a Docker Compose app yet."
            : "This app has no files to back up here. Add a storage folder in Settings. It starts with the next deploy."}
        </EmptyState>
      </Tray>
    )
  }
  const paths = <span className="wrap-anywhere">{folders.map(({ path }) => path).join(", ")}</span>
  if (!places.length) {
    return (
      <Tray title="File backups" aside={paths}>
        <EmptyState action={<Button asChild><Link to="/backups/storage/new">Add a bucket</Link></Button>}>
          There is no place for backups yet. Add a bucket from Cloudflare R2 or any S3 storage, so there is a copy of the files outside this server.
        </EmptyState>
      </Tray>
    )
  }

  const size = filesSize(folders)
  const next = schedule?.enabled ? knownTime(schedule.next_scheduled_at) : undefined
  const all = schedule?.enabled ? spaceForBackups(schedule.schedule, schedule.retention_days, size) : undefined
  const why = !schedule ? "Save the schedule first, so the backup knows where to go." : busy ? "A backup or a restore runs now." : undefined
  return (
    <Tray title="File backups" aside={paths}>
      <Facts
        items={[
          { label: "Next backup", mono: Boolean(next), value: next ? localTime(next) : "Not planned" },
          { label: "Each backup", value: size === undefined ? "Size not known" : `Up to ${formatSize(size)}` },
          { label: "In the bucket", value: all ?? (schedule?.enabled && readSchedule(schedule.schedule).every === "cron" ? "Depends on your cron schedule" : "Only what you make by hand") },
        ]}
      />
      <div className="flex flex-wrap items-center gap-3 border-t p-3.5">
        <Button busy={start.isPending} disabled={Boolean(why)} onClick={() => start.mutate()}>Back up now</Button>
        <p className="text-small text-muted-foreground">{why ?? "The app keeps running."}</p>
      </div>
    </Tray>
  )
}

type BackupListProps = { serviceName: string; backups: readonly FileBackupDTO[]; folders: readonly FileFolderDTO[]; busy: boolean }

function BackupList({ serviceName, backups, folders, busy: working }: BackupListProps) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.fileBackups })
  const replace = useMutation({
    mutationFn: (id: string) => api.restoreFileBackup(id, serviceName),
    onSuccess: refresh,
    onError: (error) => toast(`Could not replace the files. ${explain(error)}`, { tone: "error", duration: 8000 }),
  })
  const busy = working || replace.isPending

  const columns = [
    { label: "Made", render: (backup: FileBackupDTO) => <span className="font-mono text-small"><When at={backup.created_at} /></span> },
    { label: "Result", render: ({ status, error_code }: FileBackupDTO) => <><Status tone={backupPill(status).tone}>{backupPill(status).label}</Status>{status === "failed" && error_code && <span className="mt-1 block text-small">{explain(new Error(error_code))}</span>}</> },
    { label: "Why", render: (backup: FileBackupDTO) => backupReasons[backup.trigger_kind] },
    { label: "Size", mono: true, render: (backup: FileBackupDTO) => <span className="whitespace-nowrap">{backup.status === "success" ? formatSize(backup.stored_size) : "None"}</span> },
    { label: "Actions", render: (backup: FileBackupDTO) => {
      const missing = folders.filter(({ path }) => !backup.folders.includes(path)).map(({ path }) => path)
      return (
        <span className="flex flex-wrap justify-end md:-mx-3 md:-my-1.5 md:flex-nowrap md:justify-start">
          {backup.status === "success" && (
            <>
              <DownloadFiles backup={backup} />
              <ConfirmationAction
                destructive
                title={`Replace the files of ${serviceName}?`}
                description={`The files in ${backup.folders.join(" and ")} go back to ${localTime(backup.created_at)}. HostForge first backs up the files you have now. The app stops for a moment while the files change.${missing.length ? ` This backup has no copy of ${missing.join(" and ")}, so nothing changes there.` : ""}`}
                confirmLabel="Replace files"
                confirmationText={serviceName}
                onConfirm={() => replace.mutate(backup.id)}
                trigger={<Button variant="ghost" disabled={busy || missing.length === folders.length} className="px-3">Replace files</Button>}
              />
            </>
          )}
          {!isWorking(backup) && <DeleteFileBackup backup={backup} disabled={busy} />}
        </span>
      )
    } },
  ]

  return (
    <Tray title="All backups" aside={backups.length > 0 && backups.length}>
      {backups.length === 0
        ? <EmptyState>No backup yet. A backup shows here when it starts.</EmptyState>
        : <DataTable label="All backups" columns={columns} rows={backups} rowKey={({ id }) => id} />}
    </Tray>
  )
}

export function DownloadFiles({ backup }: { backup: FileBackupDTO }) {
  return <Button asChild variant="ghost" className="px-3"><a href={fileBackupDownloadURL(backup.id)} download aria-label={`Download the files of ${backup.service_name} from ${localTime(backup.created_at)}`}>Download</a></Button>
}

export function DeleteFileBackup({ backup, disabled = false }: { backup: FileBackupDTO; disabled?: boolean }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  // The row goes away with the backup, so the button stays off until then.
  const [deleted, setDeleted] = useState(false)
  const remove = useMutation({
    mutationFn: () => api.deleteFileBackup(backup.id),
    onSuccess: () => { setDeleted(true); toast("Backup deleted.") },
    onError: (error) => toast(`Could not delete this backup. ${error.message === "file_backup_bucket_failed" ? "The bucket did not delete the file. Test the bucket on the Backups page." : explain(error)}`, { tone: "error", duration: 8000 }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.fileBackups }),
  })
  return (
    <ConfirmationAction
      destructive
      title="Delete this backup?"
      description={backup.status === "success" ? "Its file in the bucket is gone, and nobody can get it back." : "It has no files. Only this line goes away."}
      confirmLabel="Delete"
      onConfirm={() => remove.mutate()}
      trigger={<Button variant="ghost" size="icon" title="Delete" aria-label={`Delete the backup of ${backup.service_name} from ${localTime(backup.created_at)}`} disabled={disabled || deleted || remove.isPending}><TrashIcon /></Button>}
    />
  )
}
