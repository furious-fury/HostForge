import { useQueries, useQuery } from "@tanstack/react-query"
import { Link, Navigate } from "react-router-dom"

import { api, APIError, type DatabaseBackupDTO, type DatabaseInstanceDTO, queryKeys, type ServiceDTO } from "@/api"
import { DataTable } from "@/components/data-table"
import { DatabaseIdentity } from "@/components/database-identity"
import { EnvironmentSwitch } from "@/components/environment-switch"
import { PlusIcon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { ProjectTabs } from "@/components/project-tabs"
import { StackIdentity } from "@/components/stack-identity"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { When } from "@/components/when"
import { isRunning } from "@/lib/deployments"
import { newServicePath, projectPath, servicePath, textLink } from "@/lib/links"
import { newestFirst, type ServiceDetail, type ServiceRow, serviceRows } from "@/lib/services"
import { useRefreshAfterDeploys } from "@/project-queries"
import { LastDeploy, RowActions, ServiceAddress } from "@/service-parts"

/** docs/ui-revamp-plan.md, screen 6. Without an environment it opens Production. */
export function ProjectScreen({ projectID, environmentID }: { projectID: string; environmentID?: string }) {
  const filter = { applicationID: projectID, environmentID, limit: 100 }
  const projectQuery = useQuery({ queryKey: queryKeys.application(projectID), queryFn: ({ signal }) => api.application(projectID, signal), refetchInterval: 15_000 })
  const project = projectQuery.data
  const environment = project?.environments.find(({ id }) => id === environmentID)
  const deploymentsQuery = useQuery({
    queryKey: queryKeys.deploymentList(filter),
    queryFn: ({ signal }) => api.deployments(filter, signal),
    enabled: Boolean(environment),
    refetchInterval: ({ state }) => state.data?.deployments.some(isRunning) ? 3_000 : 15_000,
  })
  const services = project?.services ?? []
  const serviceQueries = useQueries({ queries: services.map(({ id }) => ({ queryKey: queryKeys.service(id), queryFn: ({ signal }: { signal: AbortSignal }) => api.service(id, signal), refetchInterval: 15_000 })) })
  useRefreshAfterDeploys()

  if (!project) {
    const gone = projectQuery.error instanceof APIError && projectQuery.error.status === 404
    return (
      <Page>
        <PageHeader title="Project" />
        <Tray title="Services">
          {gone
            ? <EmptyState action={<Button asChild variant="outline"><Link to="/projects">Open projects</Link></Button>}>This project does not exist any more.</EmptyState>
            : projectQuery.isError
              ? <LoadError what="this project" onRetry={() => void projectQuery.refetch()} />
              : <LoadingRows label="Loading the project" rows={5} />}
        </Tray>
      </Page>
    )
  }

  const { application, environments } = project
  if (!environment) {
    const first = environments.find(({ kind }) => kind === "production") ?? environments[0]
    if (first) return <Navigate replace to={projectPath({ projectID, environmentID: first.id })} />
    return (
      <Page>
        <PageHeader title={application.name} />
        <Tray title="Services"><EmptyState>This project has no environment, so nothing can run in it.</EmptyState></Tray>
      </Page>
    )
  }

  const details = serviceQueries.flatMap(({ data }) => data ?? [])
  const rows = serviceRows([project], details, newestFirst(deploymentsQuery.data?.deployments ?? []))
  const names = new Map(services.map(({ id, name }) => [id, name]))
  const here = services.map((service): ServiceHere => ({
    service,
    environmentID: environment.id,
    environment: environment.name,
    names,
    row: rows.find((row) => row.serviceID === service.id && row.environmentID === environment.id),
    detail: details.find((detail) => detail.service.id === service.id),
    instance: project.database_instances?.[service.id]?.find((instance) => instance.environment_id === environment.id),
  }))
  const deleted = here.filter(({ instance }) => instance?.status === "deleted" || instance?.status === "purging")
  const apps = here.filter(({ service }) => service.service_type === "application")
  const databases = here.filter((item) => item.service.service_type === "database" && !deleted.includes(item))

  const queries = [deploymentsQuery, ...serviceQueries]
  const loading = queries.some((query) => query.isPending && !query.isError)
  const failed = queries.some((query) => query.isError && !query.data)
  const retry = failed && <LoadError what="everything here" onRetry={() => queries.forEach((query) => query.isError && void query.refetch())} />
  const addService = <Button asChild><Link to={newServicePath(projectID, environment.id)}><PlusIcon />Add service</Link></Button>

  return (
    <Page>
      <PageHeader
        title={application.name}
        context={<><EnvironmentSwitch active={environment.name} environments={environments.map(({ id, name }) => ({ label: name, href: projectPath({ projectID, environmentID: id }) }))} />{application.archived && <Status tone="off">Archived</Status>}</>}
        actions={services.length > 0 && addService}
      />
      {application.description && <p className="max-w-prose text-body text-muted-foreground">{application.description}</p>}
      <ProjectTabs active="Overview" projectID={projectID} environment={environment} className="mb-0" />

      {!services.length && (
        <Tray title="Services">
          <EmptyState action={addService}>Nothing in this project yet. Add an app from GitHub, or a database.</EmptyState>
        </Tray>
      )}
      {apps.length > 0 && (
        <Tray title="Apps" aside={<Link to={`/deployments?project=${projectID}&environment=${environment.id}`} className={textLink}>All deployments</Link>}>
          {loading ? <LoadingRows label="Loading the apps" rows={apps.length} /> : <DataTable label="Apps" columns={appColumns} rows={apps} rowKey={({ service }) => service.id} />}
          {!loading && retry}
        </Tray>
      )}
      {databases.length > 0 && (
        <Tray title="Databases">
          {loading ? <LoadingRows label="Loading the databases" rows={databases.length} /> : <DataTable label="Databases" columns={databaseColumns} rows={databases} rowKey={({ service }) => service.id} />}
          {!loading && !apps.length && retry}
        </Tray>
      )}
      {deleted.length > 0 && (
        <Tray title="Deleted databases">
          <DataTable label="Deleted databases" columns={deletedColumns} rows={deleted} rowKey={({ service }) => service.id} />
        </Tray>
      )}
    </Page>
  )
}

/** A service, seen from one environment. Without a row it does not run there. */
type ServiceHere = { service: ServiceDTO; environmentID: string; environment: string; row?: ServiceRow; detail?: ServiceDetail; instance?: DatabaseInstanceDTO; names: ReadonlyMap<string, string> }

const databaseHref = ({ service }: ServiceHere) => `/projects/${service.application_id}/services/${service.id}`

/** The logo of the stack or the engine, then the name. */
function Name({ service, href }: { service: ServiceDTO; href: string }) {
  const logo = service.service_type === "database"
    ? <DatabaseIdentity engine={service.stack_kind} label={service.stack_label} showLabel={false} />
    : <StackIdentity kind={service.stack_kind} label={service.stack_label} showLabel={false} />
  return <span className="flex items-center gap-3">{logo}<Link to={href} className={`${textLink} md:whitespace-nowrap`}>{service.name}</Link></span>
}

function Now({ row }: ServiceHere) {
  return row ? <Status tone={row.status.tone}>{row.status.label}</Status> : <Status tone="off">Not set up</Status>
}

const appColumns = [
  { label: "App", render: (item: ServiceHere) => <Name service={item.service} href={servicePath({ projectID: item.service.application_id, environmentID: item.environmentID, serviceID: item.service.id })} /> },
  { label: "Now", render: Now },
  { label: "Last deploy", render: ({ row }: ServiceHere) => row ? <LastDeploy row={row} /> : "None yet" },
  { label: "Address", render: ({ row }: ServiceHere) => row ? <ServiceAddress row={row} /> : "None", mono: true },
  { label: "Actions", render: (item: ServiceHere) => item.row ? <RowActions row={item.row} /> : <Link to={`${servicePath({ projectID: item.service.application_id, environmentID: item.environmentID, serviceID: item.service.id })}/settings`} aria-label={`Set up ${item.service.name} in ${item.environment}`} className={textLink}>Set up</Link> },
]

const databaseColumns = [
  { label: "Database", render: (item: ServiceHere) => <Name service={item.service} href={databaseHref(item)} /> },
  { label: "Now", render: Now },
  { label: "Last backup", render: ({ row, service }: ServiceHere) => row?.instanceID ? <LastBackup instanceID={row.instanceID} href={`/projects/${service.application_id}/services/${service.id}#backups`} /> : "None" },
  { label: "Used by", render: (item: ServiceHere) => usedBy(item) },
  { label: "Actions", render: ({ row }: ServiceHere) => row ? <RowActions row={row} /> : "None" },
]

const deletedColumns = [
  { label: "Database", render: (item: ServiceHere) => <Name service={item.service} href={databaseHref(item)} /> },
  { label: "Now", render: ({ instance }: ServiceHere) => <Status tone="off">{instance?.status === "purging" ? "Deleting its data" : "Deleted"}</Status> },
  { label: "Data is kept until", render: ({ instance }: ServiceHere) => instance?.purge_after ? new Date(instance.purge_after).toLocaleString() : "Not known", mono: true },
]

const backupResults: Record<DatabaseBackupDTO["status"], { tone: "good" | "bad" | "running" | "off"; label: string }> = {
  success: { tone: "good", label: "Saved" },
  failed: { tone: "bad", label: "Failed" },
  running: { tone: "running", label: "Running" },
  queued: { tone: "off", label: "Waiting" },
  cancelled: { tone: "off", label: "Cancelled" },
  deleting: { tone: "off", label: "Deleting" },
}

function LastBackup({ instanceID, href }: { instanceID: string; href: string }) {
  const { data, isError } = useQuery({ queryKey: ["database-backups", instanceID], queryFn: ({ signal }) => api.databaseBackups(instanceID, signal), refetchInterval: 60_000 })
  if (!data) return isError ? "Could not load" : "Loading"
  const last = [...data.backups].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]
  if (!last) return <Link to={href} className={textLink}>None yet</Link>
  const { tone, label } = backupResults[last.status]
  return (
    <Link to={href} className={`${textLink} inline-flex items-center gap-2 whitespace-nowrap`}>
      <Status tone={tone}>{label}</Status>
      <span className="font-mono text-small font-normal text-muted-foreground"><When at={last.created_at} /></span>
    </Link>
  )
}

function usedBy({ detail, instance, names }: ServiceHere) {
  if (!detail) return "Could not load"
  const users = instance ? detail.database_bindings?.[instance.id] ?? [] : []
  const apps = [...new Set(users.map((binding) => binding.consumer_service_id))]
  return apps.length ? apps.map((id) => names.get(id) ?? "a deleted app").join(", ") : "No app"
}
