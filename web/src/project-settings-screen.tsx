import { useMutation, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, type ReactNode, useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router-dom"

import { api, type EnvironmentDTO, queryKeys } from "@/api"
import { ConfirmationAction } from "@/components/confirmation-action"
import { Field } from "@/components/field"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { ProjectTabs } from "@/components/project-tabs"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { errorText } from "@/lib/format"
import { textLink } from "@/lib/links"
import type { ProjectDetail } from "@/lib/services"
import { LoadedProject } from "@/project-page"
import { SaveRow } from "@/save-row"
import { useToast } from "@/toast-provider"

/** docs/ui-revamp-plan.md, screen 9. */
export function ProjectSettingsScreen({ projectID }: { projectID: string }) {
  const [search] = useSearchParams()
  return (
    <LoadedProject projectID={projectID} what="Settings">
      {(project) => (
        <Page>
          <PageHeader title={project.application.name} context={project.application.archived && <Status tone="off">Archived</Status>} />
          <ProjectTabs active="Settings" projectID={projectID} environmentID={project.environments.find(({ id }) => id === search.get("environment"))?.id} className="mb-0" />
          <Details project={project} />
          <Environments projectID={projectID} environments={project.environments} />
          <Archive project={project} />
          <Delete project={project} />
        </Page>
      )}
    </LoadedProject>
  )
}

function useRefreshProjects() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: queryKeys.applications })
}

function Details({ project: { application } }: { project: ProjectDetail }) {
  const toast = useToast()
  const refresh = useRefreshProjects()
  const [draft, setDraft] = useState<{ name?: string; description?: string }>({})
  const { name, description } = { ...application, ...draft }
  const save = useMutation({
    mutationFn: () => api.updateApplication(application.id, { name: name.trim(), description: description.trim() }),
    onSuccess: async () => { toast("Project saved."); await refresh(); setDraft({}) },
  })
  return (
    <Tray title="Details">
      <form onSubmit={(event: FormEvent) => { event.preventDefault(); save.mutate() }}>
        <div className="grid items-start gap-4 p-3.5 md:grid-cols-2">
          <Field label="Name" error={name.trim() ? undefined : "The project needs a name."}>
            {(control) => <Input {...control} autoComplete="off" value={name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />}
          </Field>
          <Field label="Description (optional)">
            {(control) => <Input {...control} autoComplete="off" value={description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />}
          </Field>
        </div>
        <SaveRow busy={save.isPending} changed={name.trim() !== application.name || description.trim() !== application.description} valid={Boolean(name.trim())} error={save.error && errorText(save.error)} onReset={() => { save.reset(); setDraft({}) }} />
      </form>
    </Tray>
  )
}

const kinds: Record<EnvironmentDTO["kind"], string> = { production: "The live environment", staging: "The test environment" }

function Environments({ projectID, environments }: { projectID: string; environments: EnvironmentDTO[] }) {
  const toast = useToast()
  const refresh = useRefreshProjects()
  const [draft, setDraft] = useState<Record<string, string>>({})
  const nameOf = ({ id, name }: EnvironmentDTO) => draft[id] ?? name
  const changed = environments.filter((environment) => nameOf(environment).trim() !== environment.name)
  const problem = (environment: EnvironmentDTO) => {
    const name = nameOf(environment).trim().toLowerCase()
    if (!name) return "The environment needs a name."
    if (environments.some((other) => other.id !== environment.id && nameOf(other).trim().toLowerCase() === name)) return "Two environments cannot have the same name."
  }
  const save = useMutation({
    mutationFn: async () => {
      for (const environment of changed) await api.updateEnvironment(projectID, environment.id, { name: nameOf(environment).trim() })
    },
    onSuccess: () => { toast("Environment names saved."); setDraft({}) },
    // One of two can be saved before the other fails.
    onSettled: refresh,
  })
  return (
    <Tray title="Environments">
      <form onSubmit={(event: FormEvent) => { event.preventDefault(); save.mutate() }}>
        <div className="grid items-start gap-4 p-3.5 md:grid-cols-2">
          {environments.map((environment) => (
            <Field key={environment.id} label={kinds[environment.kind]} error={problem(environment)}>
              {(control) => <Input {...control} autoComplete="off" value={nameOf(environment)} onChange={(event) => setDraft({ ...draft, [environment.id]: event.target.value })} />}
            </Field>
          ))}
        </div>
        <p className="px-3.5 pb-3.5 text-small text-muted-foreground">Only the names change. Your apps, addresses and variables stay as they are.</p>
        <SaveRow busy={save.isPending} changed={changed.length > 0} valid={!environments.some(problem)} error={save.error && errorText(save.error)} onReset={() => { save.reset(); setDraft({}) }} />
      </form>
    </Tray>
  )
}

function Archive({ project: { application } }: { project: ProjectDetail }) {
  const toast = useToast()
  const refresh = useRefreshProjects()
  const { archived } = application
  const change = useMutation({
    mutationFn: () => api.updateApplication(application.id, { archived: !archived }),
    onSuccess: async () => { toast(archived ? `${application.name} is back in the list.` : `${application.name} archived.`); await refresh() },
    onError: (error) => toast(`Could not ${archived ? "restore" : "archive"} ${application.name}. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })
  return (
    <Tray title={archived ? "Restore" : "Archive"}>
      <Row action={<Button variant="outline" busy={change.isPending} onClick={() => change.mutate()}>{archived ? "Restore project" : "Archive project"}</Button>}>
        {archived
          ? "This project is hidden from Overview and the list of projects. Its apps still run."
          : "Hides the project from Overview and the list of projects. Its apps keep running, and a push still deploys them. You can restore it at any time."}
      </Row>
    </Tray>
  )
}

function Delete({ project: { application, environments, services } }: { project: ProjectDetail }) {
  const toast = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const apps = services.filter(({ service_type }) => service_type === "application")
  const databases = services.filter(({ service_type }) => service_type === "database")
  const remove = useMutation({
    mutationFn: () => api.deleteApplication(application.id),
    onSuccess: async () => {
      toast(`${application.name} deleted.`)
      navigate("/projects", { replace: true })
      queryClient.removeQueries({ queryKey: queryKeys.application(application.id) })
      await Promise.all([queryKeys.applications, ["deployments"]].map((queryKey) => queryClient.invalidateQueries({ queryKey })))
    },
    onError: (error) => toast(`Could not delete ${application.name}. ${error.message === "application_has_database_services" ? "Delete its databases first." : errorText(error)}`, { tone: "error", duration: 8000 }),
  })

  // The server refuses this, so say it before anyone tries.
  if (databases.length) return (
    <Tray title="Delete">
      <Row action={<Button variant="outline" disabled>Delete project</Button>}>
        Delete the databases first: {databases.map(({ id, name }, index) => <span key={id}>{index > 0 && ", "}<Link to={`/projects/${application.id}/services/${id}/settings`} className={textLink}>{name}</Link></span>)}. A deleted database keeps its data for seven days, and the project stays until that data is gone too.
      </Row>
    </Tray>
  )
  const what = apps.length ? `${apps.map(({ name }) => name).join(", ")} ${apps.length === 1 ? "stops" : "stop"} in ${environments.map(({ name }) => name).join(" and ")}. ` : ""
  return (
    <Tray title="Delete">
      <Row action={(
        <ConfirmationAction
          destructive
          title={`Delete ${application.name}?`}
          description={`${what}The project, its deployments, logs, domains and variables are gone, and nobody can get them back.`}
          confirmLabel="Delete project"
          confirmationText={application.name}
          onConfirm={() => remove.mutate()}
          trigger={<Button variant="destructive" busy={remove.isPending}>Delete project</Button>}
        />
      )}>
        Deletes {apps.length ? `${apps.map(({ name }) => name).join(", ")} and ` : ""}everything else in this project: deployments, logs, domains and variables. Your repositories on GitHub stay.
      </Row>
    </Tray>
  )
}

function Row({ action, children }: { action: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-body">
      <p className="max-w-prose min-w-0 flex-1 basis-64">{children}</p>
      {action}
    </div>
  )
}
