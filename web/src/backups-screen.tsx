import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ReactNode, useState } from "react"
import { Link, useNavigate } from "react-router-dom"

import { api, type BackupDestinationDTO, type DatabaseBackupDTO, type DeletedDatabaseBackupDTO, type FileBackupDTO, queryKeys } from "@/api"
import { AppSelect } from "@/components/app-select"
import { ConfirmationAction } from "@/components/confirmation-action"
import { DataTable } from "@/components/data-table"
import { DatabaseIdentity } from "@/components/database-identity"
import { Field } from "@/components/field"
import { FolderIcon, PencilSimpleIcon, PlusIcon, TrashIcon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { When } from "@/components/when"
import { BackupState } from "@/database-parts"
import { DeleteFileBackup, DownloadFiles } from "@/file-backups-screen"
import { scheduleText } from "@/lib/backup-schedule"
import { backupPill, engineName } from "@/lib/databases"
import { filesSize } from "@/lib/file-backups"
import { errorText, formatSize, knownTime, timeUntil } from "@/lib/format"
import { databaseTabPath, servicePath, serviceTabPath, textLink } from "@/lib/links"
import type { ProjectDetail } from "@/lib/services"
import { useProjects, useRefreshServices } from "@/project-queries"
import { useToast } from "@/toast-provider"

/** docs/ui-revamp-plan.md, screen 27. */
export function BackupsScreen() {
  const databases = useQuery({ queryKey: queryKeys.databases, queryFn: ({ signal }) => api.databases(signal), refetchInterval: 15_000 })
  const files = useQuery({ queryKey: queryKeys.fileBackups, queryFn: ({ signal }) => api.fileBackups(signal), refetchInterval: 15_000 })
  const storage = useQuery({ queryKey: queryKeys.backupDestinations, queryFn: ({ signal }) => api.backupDestinations(signal) })
  const deleted = useQuery({ queryKey: ["database-backups", "deleted"], queryFn: ({ signal }) => api.deletedDatabaseBackups(signal) })
  // Only a deleted database asks where its copy goes.
  const { projects } = useProjects({ enabled: Boolean(deleted.data?.backups.length) })
  const sources = [databases, files]
  const rows: Row[] = [
    ...(databases.data?.databases ?? []).map((row) => ({ ...row, key: row.instance_id, href: databaseTabPath(placeOf(row), "backups"), icon: <DatabaseIdentity engine={row.engine} label={engineName(row.engine)} showLabel={false} /> })),
    ...(files.data?.apps ?? []).map((row) => {
      const size = filesSize(row.folders)
      return { ...row, key: `${row.service_id}/${row.environment_id}`, href: serviceTabPath(placeOf(row), "backups"), icon: <FileIcon />, detail: size === undefined ? "Files" : `Files, ${formatSize(size)}` }
    }),
  ].sort((a, b) => urgency(a) - urgency(b))
  const unsafe = rows.filter((row) => urgency(row) < 2).length
  const places = storage.data?.destinations
  const noStorage = places?.length === 0

  return (
    <Page>
      <PageHeader title="Backups" actions={places && places.length > 0 && <Button asChild variant="outline"><Link to={newStorage}><PlusIcon />Add a bucket</Link></Button>} />
      {noStorage && (
        <Tray title="Where backups go">
          <EmptyState action={<Button asChild><Link to={newStorage}><PlusIcon />Add a bucket</Link></Button>}>Backups need a place outside this server, so your data survives when the server breaks. Use a bucket from Cloudflare R2 or any S3 storage.</EmptyState>
        </Tray>
      )}
      <Tray title="Databases and app files" aside={rows.length > 0 && (unsafe ? `${unsafe} of ${rows.length} need attention` : rows.length)}>
        {sources.some((query) => query.isError && !query.data)
          ? <LoadError what="what needs backups" onRetry={() => sources.forEach((query) => query.isError && void query.refetch())} />
          : sources.some((query) => query.isPending)
            ? <LoadingRows label="Loading what needs backups" />
            : rows.length > 0
              ? <DataTable label="Databases and app files" columns={columns} rows={rows} rowKey={({ key }) => key} />
              : <EmptyState>Nothing to back up yet. Each database shows here, and each app with a storage folder.</EmptyState>}
      </Tray>
      {!noStorage && (
        <Tray title="Where backups go">
          {places
            ? <DataTable label="Where backups go" columns={storageColumns} rows={places} rowKey={({ id }) => id} />
            : storage.isError ? <LoadError what="your buckets" onRetry={() => void storage.refetch()} /> : <LoadingRows label="Loading your buckets" />}
        </Tray>
      )}
      {deleted.isError
        ? <Tray title="Deleted databases"><LoadError what="the backups of deleted databases" onRetry={() => void deleted.refetch()} /></Tray>
        : Boolean(deleted.data?.backups.length) && (
          <Tray title="Deleted databases" aside="only their backups are left">
            <DataTable label="Deleted databases" columns={deletedColumns(projects)} rows={deleted.data!.backups} rowKey={({ id }) => id} />
          </Tray>
        )}
      {Boolean(files.data?.deleted.length) && (
        <Tray title="Files of deleted apps" aside="only their backups are left">
          <DataTable label="Files of deleted apps" columns={deletedAppColumns} rows={files.data!.deleted} rowKey={({ id }) => id} />
        </Tray>
      )}
    </Page>
  )
}

const newStorage = "/backups/storage/new"

/** A database or the files of an app, in one environment. */
type Row = {
  key: string
  icon: ReactNode
  detail?: string
  /** The page with its backups. */
  href: string
  service_name: string
  application_name: string
  environment_name: string
  last_backup?: Pick<DatabaseBackupDTO, "status" | "created_at">
  backup_schedule?: string
  backup_timezone?: string
  backup_destination?: string
  next_backup_at?: string
}

function FileIcon() {
  return <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-card text-muted-foreground"><FolderIcon size={20} /></span>
}

/** A failed backup first, then what nothing backs up. */
const urgency = ({ last_backup, backup_schedule }: Row) => last_backup && backupPill(last_backup.status).tone === "bad" ? 0 : backup_schedule ? 2 : 1

const placeOf = ({ application_id, environment_id, service_id }: { application_id: string; environment_id: string; service_id: string }) => ({ projectID: application_id, environmentID: environment_id, serviceID: service_id })

const columns = [
  { label: "Name", render: (row: Row) => <span className="flex items-center gap-3">{row.icon}<span className="min-w-0"><Link to={row.href} className={textLink}>{row.service_name}</Link>{row.detail && <span className="block max-md:-mt-2 text-small font-normal text-muted-foreground">{row.detail}</span>}</span></span> },
  { label: "Project", render: (row: Row) => <><span className="block max-w-48 truncate" title={row.application_name}>{row.application_name}</span><span className="block text-small">{row.environment_name}</span></> },
  { label: "Last backup", render: (row: Row) => <BackupState last={row.last_backup} href={row.href} /> },
  { label: "Next backup", render: (row: Row) => <NextBackup {...row} /> },
  { label: "Goes to", render: ({ backup_destination }: Row) => backup_destination || "Not set" },
]

function NextBackup(row: Row) {
  if (!row.backup_schedule) return <Link to={row.href} aria-label={`Set a backup schedule for ${row.service_name}, ${row.environment_name}`} className="focus-ring inline-flex rounded-control"><Status tone="warning">No schedule</Status></Link>
  return (
    <>
      <span className="block font-mono text-small whitespace-nowrap text-foreground">{row.next_backup_at ? <time dateTime={row.next_backup_at} title={new Date(row.next_backup_at).toLocaleString()}>{timeUntil(row.next_backup_at)}</time> : "Not planned"}</span>
      <span className="block text-small">{scheduleText(row.backup_schedule)}{row.backup_timezone && ` (${row.backup_timezone})`}</span>
    </>
  )
}

const storageColumns = [
  { label: "Name", render: ({ name }: BackupDestinationDTO) => name },
  { label: "Kind", render: ({ provider }: BackupDestinationDTO) => provider === "r2" ? "Cloudflare R2" : "S3" },
  { label: "Bucket", mono: true, render: ({ bucket, object_prefix }: BackupDestinationDTO) => [bucket, object_prefix].filter(Boolean).join("/") },
  { label: "Last test", render: (place: BackupDestinationDTO) => (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      {place.last_test_status === "success" ? <Status tone="good">Works</Status> : place.last_test_status === "failed" ? <Status tone="bad">Failed</Status> : "Not tested"}
      {knownTime(place.last_tested_at) && <span className="font-mono text-small"><When at={place.last_tested_at!} /></span>}
    </span>
  ) },
  { label: "Actions", render: (place: BackupDestinationDTO) => <StorageActions place={place} /> },
]

function StorageActions({ place }: { place: BackupDestinationDTO }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  // A failed test changes the list too.
  const onSettled = () => queryClient.invalidateQueries({ queryKey: queryKeys.backupDestinations })
  const failed = (what: string) => (error: Error) => toast(`${what} ${storageErrors[error.message] ?? errorText(error)}`, { tone: "error", duration: 8000 })
  const test = useMutation({ mutationFn: () => api.testBackupDestination(place.id), onSuccess: () => toast(`${place.name} works.`), onError: failed(`${place.name} does not work.`), onSettled })
  const remove = useMutation({ mutationFn: () => api.deleteBackupDestination(place.id), onSuccess: () => toast(`${place.name} removed.`), onError: failed(`Could not remove ${place.name}.`), onSettled })
  const busy = test.isPending || remove.isPending

  return (
    <span className="flex justify-end md:-mx-3 md:-my-1.5 md:justify-start">
      <Button variant="ghost" busy={test.isPending} disabled={busy} onClick={() => test.mutate()} aria-label={`Test ${place.name}`} className="px-3">Test</Button>
      <Button asChild variant="ghost" size="icon"><Link to={`/backups/storage/${place.id}`} title="Edit" aria-label={`Edit ${place.name}`}><PencilSimpleIcon /></Link></Button>
      <ConfirmationAction destructive title={`Remove ${place.name}?`} description="HostForge forgets the bucket and its keys. It does not delete files in the bucket. This works only when no schedule and no backup uses it." confirmLabel="Remove" onConfirm={() => remove.mutate()} trigger={<Button variant="ghost" size="icon" title="Remove" aria-label={`Remove ${place.name}`} disabled={busy}><TrashIcon /></Button>} />
    </span>
  )
}

const storageErrors: Record<string, string> = {
  backup_destination_test_failed: "HostForge could not write, read and delete a test file. Check the bucket and its keys.",
  delete_backup_destination_failed: "A schedule or a backup still uses it. Move the schedules to another bucket and delete those backups first.",
}

const deletedAppColumns = [
  { label: "App", render: (backup: FileBackupDTO) => <span className="flex items-center gap-3"><FileIcon /><span className="min-w-0"><span className="block">{backup.service_name}</span><span className="block font-mono text-small font-normal wrap-anywhere text-muted-foreground">{backup.folders.join(", ")}</span></span></span> },
  { label: "Was in", render: (backup: FileBackupDTO) => `${backup.application_name}, ${backup.environment_name}` },
  { label: "Made", render: (backup: FileBackupDTO) => <span className="font-mono text-small"><When at={backup.created_at} /></span> },
  { label: "Size", mono: true, render: (backup: FileBackupDTO) => formatSize(backup.stored_size) },
  { label: "Kept until", mono: true, render: (backup: FileBackupDTO) => knownTime(backup.expires_at) ? new Date(backup.expires_at!).toLocaleDateString() : "Always" },
  { label: "Actions", render: (backup: FileBackupDTO) => <span className="flex justify-end md:-mx-3 md:-my-1.5 md:justify-start"><DownloadFiles backup={backup} /><DeleteFileBackup backup={backup} /></span> },
]

const deletedColumns = (projects: ProjectDetail[]) => [
  { label: "Database", render: (backup: DeletedDatabaseBackupDTO) => <span className="flex items-center gap-3"><DatabaseIdentity engine={backup.engine} label={engineName(backup.engine)} showLabel={false} /><span className="font-semibold">{backup.service_name || backup.database_name}</span></span> },
  { label: "Was in", render: (backup: DeletedDatabaseBackupDTO) => [backup.application_name, backup.environment_name].filter(Boolean).join(", ") || "Not known" },
  { label: "Made", render: (backup: DeletedDatabaseBackupDTO) => <span className="font-mono text-small"><When at={backup.created_at} /></span> },
  { label: "Size", mono: true, render: (backup: DeletedDatabaseBackupDTO) => formatSize(backup.compressed_size) },
  { label: "Kept until", mono: true, render: (backup: DeletedDatabaseBackupDTO) => knownTime(backup.expires_at) ? new Date(backup.expires_at!).toLocaleDateString() : "Always" },
  { label: "Actions", render: (backup: DeletedDatabaseBackupDTO) => <DeletedActions backup={backup} projects={projects} /> },
]

const knownErrors: Record<string, string> = {
  database_service_name_conflict: "The project already has a service with this name. Pick another name.",
  database_restore_target_creation_failed: "The server could not make the new database. It can be out of free CPU or memory.",
  database_transfer_rate_limited: "The server already made many backups and restores this hour. Try again later.",
  database_backup_delete_unavailable: "A restore uses this backup now. Delete it when that is done.",
  database_backup_object_delete_failed: "The bucket did not delete the file. Check its keys below.",
}

function DeletedActions({ backup, projects }: { backup: DeletedDatabaseBackupDTO; projects: ProjectDetail[] }) {
  const toast = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const refresh = useRefreshServices()
  const [name, setName] = useState(backup.service_name)
  const [projectID, setProjectID] = useState(backup.application_id)
  const [environmentID, setEnvironmentID] = useState(backup.environment_id)
  // The old project or environment can be gone too.
  const project = projects.find(({ application }) => application.id === projectID) ?? projects.at(0)
  const environment = project?.environments.find(({ id }) => id === environmentID) ?? project?.environments.at(0)
  const failed = (what: string) => (error: Error) => toast(`Could not ${what}. ${knownErrors[error.message] ?? errorText(error)}`, { tone: "error", duration: 8000 })

  const restore = useMutation({
    mutationFn: () => api.restoreDatabaseBackup(backup.id, { mode: "new_service", name: name.trim(), application_id: project!.application.id, environment_id: environment!.id }),
    onSuccess: async ({ target_instance: target }) => {
      await refresh()
      if (target) navigate(servicePath({ projectID: project!.application.id, environmentID: target.environment_id, serviceID: target.service_id }))
    },
    onError: failed("make the database"),
  })
  const remove = useMutation({
    mutationFn: () => api.deleteDatabaseBackup(backup.id),
    onSuccess: async () => { toast("Backup deleted."); await queryClient.invalidateQueries({ queryKey: ["database-backups", "deleted"] }) },
    onError: failed("delete this backup"),
  })
  const busy = restore.isPending || remove.isPending
  const made = new Date(backup.created_at).toLocaleString()

  return (
    <span className="flex flex-wrap justify-end md:-mx-3 md:-my-1.5 md:flex-nowrap md:justify-start">
      <ConfirmationAction
        title="Make a new database from this backup?"
        description={`It gets the data from ${made}, and a new internal URL.`}
        confirmLabel="Make the database"
        valid={Boolean(name.trim() && project && environment)}
        onConfirm={() => restore.mutate()}
        trigger={<Button variant="ghost" busy={restore.isPending} disabled={busy || !projects.length} title={projects.length ? undefined : "Make a project first"} className="px-3">Make a new database</Button>}
      >
        <div className="flex flex-col gap-4">
          <Field label="Name">{(control) => <Input {...control} value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" />}</Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Project">{() => <AppSelect aria-label="Project" className="w-full" options={projects.map(({ application }) => ({ value: application.id, label: application.name }))} value={project?.application.id} onValueChange={setProjectID} />}</Field>
            <Field label="Environment">{() => <AppSelect aria-label="Environment" className="w-full" options={(project?.environments ?? []).map(({ id, name }) => ({ value: id, label: name }))} value={environment?.id} onValueChange={setEnvironmentID} />}</Field>
          </div>
        </div>
      </ConfirmationAction>
      <ConfirmationAction destructive title="Delete this backup?" description="Its file in the bucket is gone, and nobody can get it back." confirmLabel="Delete" onConfirm={() => remove.mutate()} trigger={<Button variant="ghost" size="icon" title="Delete" aria-label={`Delete the backup of ${backup.service_name} from ${made}`} disabled={busy}><TrashIcon /></Button>} />
    </span>
  )
}
