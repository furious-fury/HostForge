import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { Link, useNavigate } from "react-router-dom"

import { api, type DatabaseInstanceDTO, type DeletedDatabaseBackupDTO, type ServiceDTO } from "@/api"
import { AppSelect } from "@/components/app-select"
import { ConfirmationAction } from "@/components/confirmation-action"
import { DataTable } from "@/components/data-table"
import { DatabaseIdentity } from "@/components/database-identity"
import { Field } from "@/components/field"
import { TrashIcon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { When } from "@/components/when"
import { LastBackup } from "@/database-parts"
import { engineName } from "@/lib/databases"
import { errorText, formatSize, knownTime } from "@/lib/format"
import { databaseTabPath, servicePath, textLink } from "@/lib/links"
import type { ProjectDetail } from "@/lib/services"
import { useProjects, useRefreshServices } from "@/project-queries"
import { useToast } from "@/toast-provider"

/** docs/ui-revamp-plan.md, screen 27. The schedules and the storage places come later. */
export function BackupsScreen() {
  const projects = useProjects({ live: true })
  const deleted = useQuery({ queryKey: ["database-backups", "deleted"], queryFn: ({ signal }) => api.deletedDatabaseBackups(signal) })
  const databases = projects.projects.flatMap((project) => project.services.filter(({ service_type }) => service_type === "database").flatMap((service) =>
    (project.database_instances?.[service.id] ?? []).filter(({ desired_state }) => desired_state !== "deleted").map((instance): Row => ({ project, service, instance }))))

  return (
    <Page>
      <PageHeader title="Backups" actions={<Button asChild variant="outline"><Link to="/settings">Backup storage</Link></Button>} />
      <Tray title="Databases">
        {projects.isPending
          ? <LoadingRows label="Loading the databases" />
          : databases.length > 0
            ? <DataTable label="Databases" columns={columns} rows={databases} rowKey={({ instance }) => instance.id} />
            : !projects.isError && <EmptyState>No database yet. Each database and its last backup show here.</EmptyState>}
        {!projects.isPending && projects.isError && <LoadError what="every database" onRetry={projects.refetch} />}
      </Tray>
      {deleted.isError
        ? <Tray title="Deleted databases"><LoadError what="the backups of deleted databases" onRetry={() => void deleted.refetch()} /></Tray>
        : Boolean(deleted.data?.backups.length) && (
          <Tray title="Deleted databases" aside="only their backups are left">
            <DataTable label="Deleted databases" columns={deletedColumns(projects.projects)} rows={deleted.data!.backups} rowKey={({ id }) => id} />
          </Tray>
        )}
    </Page>
  )
}

type Row = { project: ProjectDetail; service: ServiceDTO; instance: DatabaseInstanceDTO }

const placeOf = ({ project, service, instance }: Row) => ({ projectID: project.application.id, environmentID: instance.environment_id, serviceID: service.id })

const columns = [
  { label: "Database", render: (row: Row) => <span className="flex items-center gap-3"><DatabaseIdentity engine={row.service.stack_kind} label={row.service.stack_label} showLabel={false} /><Link to={servicePath(placeOf(row))} className={textLink}>{row.service.name}</Link></span> },
  { label: "Project", render: ({ project }: Row) => project.application.name },
  { label: "Environment", render: ({ project, instance }: Row) => project.environments.find(({ id }) => id === instance.environment_id)?.name ?? "Not known" },
  { label: "Last backup", render: (row: Row) => <LastBackup instanceID={row.instance.id} href={databaseTabPath(placeOf(row), "backups")} /> },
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
  database_backup_delete_unavailable: "A new database was made from this backup, so it stays.",
  database_backup_object_delete_failed: "The backup storage did not delete the file. Check its keys in Settings.",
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
      <ConfirmationAction destructive title="Delete this backup?" description="Its file in the backup storage is gone, and nobody can get it back." confirmLabel="Delete" onConfirm={() => remove.mutate()} trigger={<Button variant="ghost" size="icon" title="Delete" aria-label={`Delete the backup of ${backup.service_name} from ${made}`} disabled={busy}><TrashIcon /></Button>} />
    </span>
  )
}
