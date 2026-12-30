import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { Link, useNavigate } from "react-router-dom"

import { api, type ListedDatabaseDTO, queryKeys } from "@/api"
import { AppSelect } from "@/components/app-select"
import { ConfirmationAction } from "@/components/confirmation-action"
import { DataTable } from "@/components/data-table"
import { DatabaseIdentity } from "@/components/database-identity"
import { Field } from "@/components/field"
import { PlusIcon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { BackupState } from "@/database-parts"
import { scheduleText } from "@/lib/backup-schedule"
import { databaseOverallPill, engineName } from "@/lib/databases"
import { formatSize } from "@/lib/format"
import { databaseTabPath, projectPath, servicePath, textLink } from "@/lib/links"

const everyEngine = "all"

/** docs/ui-revamp-plan.md, screen 24. */
export function DatabasesScreen() {
  const query = useQuery({
    queryKey: queryKeys.databases,
    queryFn: ({ signal }) => api.databases(signal),
    refetchInterval: ({ state }) => state.data?.databases.some(({ current_operation }) => current_operation) ? 2_000 : 15_000,
  })
  const [text, setText] = useState("")
  const [engine, setEngine] = useState(everyEngine)

  const all = query.data?.databases ?? []
  const engines = [...new Set(all.map((database) => database.engine))].sort()
  const words = text.trim().toLowerCase()
  const shown = all.filter((database) => (engine === everyEngine || database.engine === engine)
    && `${database.service_name} ${database.application_name} ${database.environment_name}`.toLowerCase().includes(words))

  return (
    <Page>
      <PageHeader title="Databases" actions={all.length > 0 && <AddDatabaseButton />} />
      <Tray title="All databases" aside={all.length > 0 && (shown.length === all.length ? all.length : `${shown.length} of ${all.length}`)}>
        {all.length > 0 && (
          <div className="flex gap-2 border-b p-2">
            <Input type="search" aria-label="Search databases" placeholder="Search" value={text} onChange={(event) => setText(event.target.value)} className="min-w-0 md:max-w-96" />
            {engines.length > 1 && <AppSelect aria-label="Engine" value={engine} onValueChange={setEngine} options={[{ value: everyEngine, label: "All engines" }, ...engines.map((id) => ({ value: id, label: engineName(id) }))]} className="w-40 shrink-0" />}
          </div>
        )}
        {query.isPending
          ? <LoadingRows label="Loading the databases" />
          : !query.data
            ? <LoadError what="your databases" onRetry={() => void query.refetch()} />
            : shown.length
              ? <DataTable label="Databases" columns={columns} rows={shown} rowKey={({ instance_id }) => instance_id} />
              : all.length
                ? <EmptyState action={<Button variant="outline" onClick={() => { setText(""); setEngine(everyEngine) }}>Show all databases</Button>}>No database matches.</EmptyState>
                : <EmptyState action={<AddDatabaseButton />}>No databases yet. A database belongs to a project, and every app on this server can use it.</EmptyState>}
      </Tray>
    </Page>
  )
}

const placeOf = ({ application_id, environment_id, service_id }: Pick<ListedDatabaseDTO, "application_id" | "environment_id" | "service_id">) => ({ projectID: application_id, environmentID: environment_id, serviceID: service_id })

const columns = [
  { label: "Database", render: (database: ListedDatabaseDTO) => (
    <span className="flex items-center gap-3">
      <DatabaseIdentity engine={database.engine} label={engineName(database.engine)} showLabel={false} />
      <span>
        <Link to={servicePath(placeOf(database))} className={`${textLink} md:whitespace-nowrap`}>{database.service_name}</Link>
        <span className="block text-small font-normal whitespace-nowrap text-muted-foreground max-md:pb-1">{engineName(database.engine)} {database.engine_version}</span>
      </span>
    </span>
  ) },
  { label: "Project", render: (database: ListedDatabaseDTO) => (
    <Link to={projectPath(placeOf(database))} className="focus-ring inline-block rounded-control hover:text-foreground hover:underline">
      <span className="block max-w-48 truncate" title={database.application_name}>{database.application_name}</span>
      <span className="block text-small">{database.environment_name}</span>
    </Link>
  ) },
  { label: "Now", render: (database: ListedDatabaseDTO) => <Now {...database} /> },
  { label: "Storage", mono: true, render: ({ storage_used_bytes }: ListedDatabaseDTO) => storage_used_bytes ? formatSize(storage_used_bytes) : "Not yet" },
  { label: "Last backup", render: (database: ListedDatabaseDTO) => <Backups {...database} /> },
  { label: "Outside access", render: ({ outside_access }: ListedDatabaseDTO) => outside_access ? <span className="font-semibold text-foreground">On</span> : "Off" },
]

function Now({ status, desired_state, current_operation }: ListedDatabaseDTO) {
  const { tone, label } = databaseOverallPill([{ status }], current_operation && { operation_type: current_operation })
  // Nobody asked for this stop.
  return <Status tone={label === "Stopped" && desired_state === "running" ? "bad" : tone}>{label}</Status>
}

/** The last backup, with the schedule under it. */
function Backups({ last_backup, backup_schedule, ...database }: ListedDatabaseDTO) {
  const href = databaseTabPath(placeOf(database), "backups")
  return (
    <span className="flex flex-col items-start gap-1 whitespace-nowrap max-md:items-end">
      <BackupState last={last_backup} href={href} />
      {backup_schedule
        ? <span className="text-small">{scheduleText(backup_schedule)}</span>
        : <Link to={href} aria-label={`Set a backup schedule for ${database.service_name}, ${database.environment_name}`} className="focus-ring inline-flex rounded-control"><Status tone="warning">No schedule</Status></Link>}
    </span>
  )
}

/** A database needs a project, so this asks which one when there is a choice. */
function AddDatabaseButton() {
  const navigate = useNavigate()
  const { data } = useQuery({ queryKey: queryKeys.applications, queryFn: ({ signal }) => api.applications(signal) })
  const projects = (data?.applications ?? []).filter(({ archived }) => !archived)
  const [choice, setChoice] = useState("")
  const projectID = choice || projects[0]?.id
  const formPath = `/projects/${projectID}/services/new?type=database`

  if (!data) return <Button disabled><PlusIcon />Add database</Button>
  if (!projects.length) return <Button asChild><Link to="/projects/new"><PlusIcon />New project</Link></Button>
  if (projects.length === 1) return <Button asChild><Link to={formPath}><PlusIcon />Add database</Link></Button>
  return (
    <ConfirmationAction
      trigger={<Button><PlusIcon />Add database</Button>}
      title="Add a database"
      description="Pick the project it belongs to. Apps in other projects can use it too."
      confirmLabel="Continue"
      onOpen={() => setChoice("")}
      onConfirm={() => navigate(formPath)}
    >
      <Field label="Project">{() => <AppSelect aria-label="Project" searchable={projects.length > 8} value={projectID} onValueChange={setChoice} options={projects.map(({ id, name }) => ({ value: id, label: name }))} className="w-full" />}</Field>
    </ConfirmationAction>
  )
}
