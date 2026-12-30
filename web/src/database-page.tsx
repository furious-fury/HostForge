import { useMutation, useQuery } from "@tanstack/react-query"
import { type ReactNode, useState } from "react"
import { Link, Navigate } from "react-router-dom"

import { api, type DatabaseInstanceDTO, type DatabaseOperationDTO, queryKeys, type ServiceDTO } from "@/api"
import { ConfirmationAction } from "@/components/confirmation-action"
import { DatabaseIdentity } from "@/components/database-identity"
import { type DatabaseTabName, DatabaseTabs } from "@/components/database-tabs"
import { EnvironmentSwitch } from "@/components/environment-switch"
import { Facts } from "@/components/facts"
import { ArrowClockwiseIcon, PauseIcon, PlayIcon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { LastBackup } from "@/database-parts"
import { InitialAccess } from "@/initial-access"
import { currentJob, databaseJobs, databaseJobTitle, databaseOverallPill, databaseStepLabel, engineName, isWorking } from "@/lib/databases"
import { errorText, knownTime } from "@/lib/format"
import { databaseTabPath, newServicePath, servicePath, type ServicePlace } from "@/lib/links"
import { type ProjectDetail, type ServiceDetail, type ServiceRow, serviceRows } from "@/lib/services"
import { useRefreshServices } from "@/project-queries"
import { ServiceNotLoaded } from "@/service-page"
import { RestartAction, StopAction } from "@/service-parts"
import { useToast } from "@/toast-provider"

export type DatabasePageData = {
  project: ProjectDetail
  place: ServicePlace
  /** The name of the environment. */
  environment: string
  service: ServiceDTO
  detail: ServiceDetail
  row: ServiceRow
  /** The database in this environment. */
  instance: DatabaseInstanceDTO
  engine: string
  /** The jobs of this environment, newest first. */
  jobs: DatabaseOperationDTO[]
  /** The job that runs now. */
  job?: DatabaseOperationDTO
}

const tabPaths: Record<DatabaseTabName, string> = { Overview: "", Backups: "/backups", Settings: "/settings" }

/** The header and tabs that every page of a database shares. docs/ui-revamp-plan.md, screen 20. */
export function DatabasePage({ place, tab, children }: { place: ServicePlace; tab: DatabaseTabName; children: (data: DatabasePageData) => ReactNode }) {
  const { projectID, environmentID, serviceID } = place
  const projectQuery = useQuery({ queryKey: queryKeys.application(projectID), queryFn: ({ signal }) => api.application(projectID, signal), refetchInterval: 15_000 })
  const serviceQuery = useQuery({
    queryKey: queryKeys.service(serviceID),
    queryFn: ({ signal }) => api.service(serviceID, signal),
    refetchInterval: ({ state }) => state.data?.database_operations?.some(isWorking) ? 2_000 : 15_000,
  })
  const project = projectQuery.data
  const detail = serviceQuery.data
  if (!project || !detail) return <ServiceNotLoaded name={detail?.service.name} title={tab} queries={[projectQuery, serviceQuery]} />

  const { service } = detail
  const environment = project.environments.find(({ id }) => id === environmentID)
  if (!environment) return <Navigate replace to={`/projects/${projectID}/services/${serviceID}`} />
  if (service.service_type !== "database") return <Navigate replace to={servicePath(place)} />

  const instances = detail.database_instances ?? []
  const instance = instances.find((item) => item.environment_id === environmentID)
  const row = serviceRows([{ ...project, services: [service], database_instances: { [serviceID]: instances } }], [], []).find((item) => item.environmentID === environmentID)
  const engine = detail.database?.engine ?? service.stack_kind ?? ""
  const jobs = databaseJobs(detail.database_operations ?? [], instance?.id ?? "")
  const job = currentJob(jobs)

  return (
    <Page>
      <InitialAccess serviceID={serviceID} />
      <PageHeader
        title={service.name}
        context={<EnvironmentSwitch active={environment.name} environments={project.environments.map(({ id, name }) => ({ label: name, href: servicePath({ ...place, environmentID: id }) + tabPaths[tab] }))} />}
        actions={row && instance?.docker_container_id && <DatabaseActions row={row} working={Boolean(job)} />}
      />
      {instance && <DatabaseFacts place={place} instance={instance} engine={engine} job={job} inUse={Boolean(row)} />}
      <DatabaseTabs active={tab} place={place} />
      {job && (
        <Tray running title={databaseJobTitle(job)} aside={`${job.progress_percent}%`}>
          <div className="flex flex-col gap-3 p-3.5">
            <div role="progressbar" aria-label={databaseJobTitle(job)} aria-valuenow={job.progress_percent} aria-valuemin={0} aria-valuemax={100} className="h-2.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-accent-mark transition-[width] motion-reduce:transition-none" style={{ width: `${job.progress_percent}%` }} />
            </div>
            <p className="flex flex-wrap justify-between gap-x-4 text-small"><span role="status" className="font-semibold">{databaseStepLabel(job.progress_step)}</span><span className="text-muted-foreground">It continues when you leave this page.</span></p>
          </div>
        </Tray>
      )}
      {!instance
        ? (
          <Tray title={`Not in ${environment.name}`}>
            <EmptyState action={<Button asChild variant="outline"><Link to={`${newServicePath(projectID, environmentID)}&type=database`}>Add a database</Link></Button>}>
              {service.name} was not made for {environment.name}. Each environment has its own data, so add a database here.
            </EmptyState>
          </Tray>
        )
        : row
          ? children({ project, place, environment: environment.name, service, detail, row, instance, engine, jobs, job })
          : !job && <DeletedDatabase service={service} instance={instance} />}
    </Page>
  )
}

function DatabaseActions({ row, working }: { row: ServiceRow; working: boolean }) {
  const stopped = row.state === "stopped"
  return (
    <>
      {!stopped && <StopAction row={row} trigger={<Button variant="outline" disabled={working}><PauseIcon />Stop</Button>} />}
      <RestartAction row={row} trigger={<Button variant="outline" disabled={working}>{stopped ? <PlayIcon /> : <ArrowClockwiseIcon />}{stopped ? "Start" : "Restart"}</Button>} />
    </>
  )
}

function DatabaseFacts({ place, instance, engine, job, inUse }: { place: ServicePlace; instance: DatabaseInstanceDTO; engine: string; job?: DatabaseOperationDTO; inUse: boolean }) {
  const { tone, label } = databaseOverallPill([instance], job)
  return (
    <Facts
      card
      items={[
        { label: "Now", value: <Status tone={tone}>{label}</Status> },
        { label: "Engine", value: <span className="flex items-center gap-2"><DatabaseIdentity engine={engine} label={engineName(engine)} showLabel={false} iconClassName="size-7" imageClassName="size-5" />{engineName(engine)} {instance.engine_version}</span> },
        ...(inUse ? [{ label: "Last backup", value: <LastBackup instanceID={instance.id} href={databaseTabPath(place, "backups")} /> }] : []),
      ]}
    />
  )
}

/** The data stays for seven days. Then the server deletes it by itself. */
function DeletedDatabase({ service, instance }: { service: ServiceDTO; instance: DatabaseInstanceDTO }) {
  const toast = useToast()
  const refresh = useRefreshServices()
  const until = knownTime(instance.purge_after)
  const [openedAt] = useState(() => Date.now())
  const expired = until ? Date.parse(until) <= openedAt : false
  const failed = (what: string) => (error: Error) => toast(`Could not ${what} ${service.name}. ${errorText(error)}`, { tone: "error", duration: 8000 })
  const restore = useMutation({ mutationFn: () => api.restoreDeletedDatabase(service.id), onSuccess: refresh, onError: failed("restore") })
  const purge = useMutation({ mutationFn: () => api.purgeDatabaseService(service.id, service.name), onSuccess: async () => { toast(`${service.name} is gone.`); await refresh() }, onError: failed("delete") })

  if (instance.status === "purging" || !until) return <Tray title="Deleted"><EmptyState>HostForge deletes the data of {service.name} now.</EmptyState></Tray>
  return (
    <Tray title="Deleted">
      <EmptyState
        action={expired
          ? <ConfirmationAction destructive title={`Delete ${service.name} for good?`} description="Its data in every environment is gone, and nobody can get it back." confirmLabel="Delete for good" confirmationText={service.name} onConfirm={() => purge.mutate()} trigger={<Button variant="destructive" busy={purge.isPending}>Delete for good</Button>} />
          : <Button busy={restore.isPending} onClick={() => restore.mutate()}>Restore {service.name}</Button>}
      >
        {expired
          ? "The seven days are over, so nobody can restore this database. The server deletes the data by itself, or you do it now."
          : `The data stays until ${new Date(until).toLocaleString()}. Restore brings it back in every environment. After that time the server deletes it for good.`}
      </EmptyState>
    </Tray>
  )
}
