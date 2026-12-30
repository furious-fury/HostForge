import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useState } from "react"
import { Link, useNavigate } from "react-router-dom"

import { api, queryKeys, type ServiceDTO, type ServiceEnvironmentDTO } from "@/api"
import { BuildFields } from "@/build-fields"
import { ComposeProblems, publicPart, useCompose } from "@/compose-parts"
import { AppSelect } from "@/components/app-select"
import { ConfirmationAction } from "@/components/confirmation-action"
import { Facts } from "@/components/facts"
import { Field } from "@/components/field"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { buildErrors, type BuildText, buildValue, newBuild } from "@/lib/build"
import { errorText } from "@/lib/format"
import { databaseTabPath, type ServicePlace, textLink } from "@/lib/links"
import type { ServiceRow } from "@/lib/services"
import { useConnectedDatabases, useRefreshServices } from "@/project-queries"
import { SaveRow } from "@/save-row"
import { ServicePage, type ServicePageData } from "@/service-page"
import { DeployToUse, Repository } from "@/service-parts"
import { ServiceStorage } from "@/service-storage"
import { useToast } from "@/toast-provider"

/** docs/ui-revamp-plan.md, screen 19. */
export function ServiceSettingsScreen({ place }: { place: ServicePlace }) {
  return <ServicePage place={place} tab="Settings" notSetUp={(data) => <Settings {...data} />}>{(data) => <Settings {...data} />}</ServicePage>
}

function Settings({ project, place, environment, service, row }: Omit<ServicePageData, "row"> & { row?: ServiceRow }) {
  // The newest deploy at the time of the change. It still has the old settings.
  const [savedAfter, setSavedAfter] = useState<string>()
  const binding = project.service_bindings[service.id]?.find(({ environment_id }) => environment_id === place.environmentID)
  const saved = () => setSavedAfter(row?.lastDeployment?.id)
  return (
    <>
      {row && savedAfter !== undefined && savedAfter === row.lastDeployment?.id && <DeployToUse row={row} what="settings" />}
      <Branch key={place.environmentID} service={service} environment={environment} environmentID={place.environmentID} binding={binding} onSaved={saved} />
      <BuildAndRun service={service} branch={binding?.branch ?? ""} onSaved={saved} />
      <ServiceStorage service={service} environment={environment} environmentID={place.environmentID} onSaved={saved} />
      <Databases project={project} place={place} environment={environment} />
      <DeleteService service={service} projectID={place.projectID} environments={project.environments.map(({ name }) => name)} />
    </>
  )
}

const knownErrors: Record<string, string> = {
  duplicate_service: "This project already has a service with this name.",
  invalid_root_directory: "The folder must be inside the repository.",
  branch_not_accessible: "This branch is not in the repository any more.",
  repository_branches_list_failed: "GitHub did not answer. Try again.",
}

const saveError = (error: Error | null) => error && (knownErrors[error.message] ?? errorText(error))

function Branch({ service, environment, environmentID, binding, onSaved }: { service: ServiceDTO; environment: string; environmentID: string; binding?: ServiceEnvironmentDTO; onSaved: () => void }) {
  const toast = useToast()
  const refresh = useRefreshServices()
  const [draft, setDraft] = useState<{ branch?: string; auto_deploy?: boolean }>({})
  const saved = { branch: binding?.branch ?? "", auto_deploy: binding?.auto_deploy ?? false }
  const { branch, auto_deploy } = { ...saved, ...draft }
  const branches = useQuery({ queryKey: queryKeys.repositoryBranches(service.repo_url, service.github_installation_id), queryFn: ({ signal }) => api.repositoryBranches(service.repo_url, service.github_installation_id, signal) })
  const save = useMutation({
    mutationFn: () => api.updateServiceBinding(service.id, environmentID, { branch, auto_deploy }),
    onSuccess: async () => {
      toast(`Branch of ${environment} saved.`)
      if (branch !== saved.branch) onSaved()
      await refresh()
      setDraft({})
    },
  })
  // The saved branch stays a choice when GitHub does not answer.
  const options = [...new Set([...(branch ? [branch] : []), ...(branches.data?.branches ?? [])])]

  return (
    <Tray title={`Deploys in ${environment}`}>
      <form onSubmit={(event: FormEvent) => { event.preventDefault(); save.mutate() }}>
        <div className="grid items-start gap-4 p-3.5 md:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            <p className="text-body font-semibold">Branch</p>
            <AppSelect searchable aria-label="Branch" options={options} value={branch} onValueChange={(value) => setDraft({ ...draft, branch: value })} placeholder={branches.isPending ? "Loading the branches" : "Choose a branch"} searchPlaceholder="Find a branch" emptyMessage="No branch has this name." disabled={!options.length} className="w-full font-mono" />
            {branches.isError && <p role="alert" className="text-small text-bad">GitHub did not send the branches. <button type="button" onClick={() => void branches.refetch()} className={textLink}>Try again</button></p>}
          </div>
          <Field label="Automatic deploy" hint={auto_deploy ? "Every push to this branch goes live." : "Only you start a deploy."}>
            {(control) => <Switch {...control} checked={auto_deploy} disabled={!branch} onCheckedChange={(value) => setDraft({ ...draft, auto_deploy: value })} />}
          </Field>
        </div>
        <SaveRow busy={save.isPending} changed={branch !== saved.branch || auto_deploy !== saved.auto_deploy} valid={Boolean(branch)} error={saveError(save.error)} onReset={() => { save.reset(); setDraft({}) }} />
      </form>
    </Tray>
  )
}

type AppText = BuildText & { name: string }

function BuildAndRun({ service, branch, onSaved }: { service: ServiceDTO; branch: string; onSaved: () => void }) {
  const toast = useToast()
  const refresh = useRefreshServices()
  const [draft, setDraft] = useState<Partial<AppText>>({})
  const changes = Object.fromEntries(Object.entries(draft).filter(([key, value]) => value.trim() !== String(service[key as keyof AppText] ?? "")))
  const value = (key: keyof AppText) => draft[key] ?? String(service[key] ?? "")
  const text = Object.fromEntries(Object.keys(newBuild).map((key) => [key, value(key as keyof BuildText)])) as BuildText
  const errors = buildErrors(text)
  // An old app can have a path without a slash. It must not block other changes.
  if (!("health_check_path" in changes)) delete errors.health_check_path
  const usesCompose = text.runtime === "compose"
  const file = useCompose(usesCompose && !errors.compose_file && branch ? { repoURL: service.repo_url, installationID: service.github_installation_id, branch, folder: text.root_directory, file: text.compose_file } : undefined)
  const { compose } = file
  // Until the file is there, the saved part is the only one to show.
  const parts = compose?.parts.length ? compose.parts.map(({ name }) => name) : [text.public_part].filter(Boolean)
  const shownPart = compose?.parts.length && !text.public_part ? publicPart(compose, "").name : text.public_part
  const runtimeError = !usesCompose ? undefined
    : file.isError ? "GitHub did not send the Compose file. Reload the page to try again."
      : compose && !compose.file ? text.compose_file.trim() ? `${branch} has no file ${text.compose_file.trim()} in this folder.` : `${branch} has no Compose file in this folder.`
        : compose?.parts.length && !parts.includes(shownPart) ? `${compose.file} has no part ${shownPart}. Choose another one.` : undefined
  const change = (next: Partial<AppText>) => setDraft({
    ...draft,
    ...next,
    // The port belongs to the part.
    ...(next.public_part && compose && { internal_port: String(publicPart(compose, next.public_part).port ?? value("internal_port")) }),
  })
  const nameError = value("name").trim() ? undefined : "The app needs a name."
  const save = useMutation({
    mutationFn: () => {
      const { internal_port, ...rest } = Object.fromEntries(Object.entries(changes).map(([key, item]) => [key, buildValue(key, item)]))
      return api.updateService(service.id, { ...rest, ...(internal_port && { internal_port: Number(internal_port) }) })
    },
    onSuccess: async () => {
      toast("Settings saved.")
      // A new name does not need a deploy.
      if (Object.keys(changes).some((key) => key !== "name")) onSaved()
      await refresh()
      setDraft({})
    },
  })

  return (
    <Tray title="Build and run" aside="the same in every environment">
      <form onSubmit={(event: FormEvent) => { event.preventDefault(); save.mutate() }}>
        <div className="border-b"><Facts items={[{ label: "Repository", mono: true, value: <Repository url={service.repo_url} /> }, { label: "To use another repository", value: "Add a new service" }]} /></div>
        <div className="grid items-start gap-4 p-3.5 md:grid-cols-2">
          <Field label="Name" error={nameError}>
            {(control) => <Input {...control} value={value("name")} onChange={(event) => setDraft({ ...draft, name: event.target.value })} autoCapitalize="none" autoComplete="off" spellCheck={false} />}
          </Field>
          <BuildFields text={{ ...text, public_part: shownPart }} errors={errors} parts={parts} found={compose?.file} runtimeError={runtimeError} onChange={change} />
        </div>
        {compose && compose.problems.length > 0 && <div className="px-3.5 pb-3.5"><ComposeProblems compose={compose} busy={file.isFetching} onCheck={() => void file.refetch()} /></div>}
        <SaveRow busy={save.isPending} changed={Object.keys(changes).length > 0} valid={!nameError && !Object.keys(errors).length} error={saveError(save.error)} onReset={() => { save.reset(); setDraft({}) }} />
      </form>
    </Tray>
  )
}

function Databases({ project, place, environment }: { project: ServicePageData["project"]; place: ServicePlace; environment: string }) {
  const { connected, isPending, isError, refetch } = useConnectedDatabases(project, place.environmentID, place.serviceID)
  const settings = (id: string) => databaseTabPath({ ...place, serviceID: id }, "settings")
  const others = project.services.filter(({ service_type }) => service_type === "database")
  return (
    <Tray title={`Databases in ${environment}`}>
      {isError ? <LoadError what="the databases" onRetry={refetch} />
        : isPending ? <LoadingRows label="Loading the databases" rows={1} />
          : connected.length === 0
            ? <EmptyState action={<Button asChild variant="outline"><Link to={others.length ? settings(others[0].id) : `/projects/${place.projectID}/services/new`}>{others.length ? `Open ${others[0].name}` : "Add a database"}</Link></Button>}>No database is connected. {others.length ? "Connect one in the settings of the database." : "A database gives its address to the app in a variable."}</EmptyState>
            : (
              <ul className="divide-y">
                {connected.map(({ id, name, variable }) => (
                  <li key={id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3.5 py-2.5 text-body">
                    <span className="min-w-0 wrap-anywhere"><span className="font-semibold">{name}</span> fills <span className="font-mono text-small">{variable}</span></span>
                    <Link to={settings(id)} className={`${textLink} inline-flex min-h-11 items-center`}>Change</Link>
                  </li>
                ))}
              </ul>
            )}
    </Tray>
  )
}

function DeleteService({ service, projectID, environments }: { service: ServiceDTO; projectID: string; environments: string[] }) {
  const toast = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const remove = useMutation({
    mutationFn: () => api.deleteService(service.id),
    onSuccess: async () => {
      toast(`${service.name} deleted.`)
      navigate(`/projects/${projectID}`, { replace: true })
      queryClient.removeQueries({ queryKey: queryKeys.service(service.id) })
      await Promise.all([queryKeys.applications, ["deployments"]].map((queryKey) => queryClient.invalidateQueries({ queryKey })))
    },
    onError: (error) => toast(`Could not delete ${service.name}. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })
  const places = environments.join(" and ")
  return (
    <Tray title="Delete">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-body">
        <p className="max-w-prose min-w-0 flex-1 basis-64">Deletes {service.name} in {places}, with its deployments, logs, domains, variables and stored files. Your repository and your databases stay.</p>
        <ConfirmationAction
          destructive
          title={`Delete ${service.name}?`}
          description={`The app stops in ${places}. Its deployments, logs, domains, variables and stored files are gone, and nobody can get them back.`}
          confirmLabel="Delete app"
          confirmationText={service.name}
          onConfirm={() => remove.mutate()}
          trigger={<Button variant="destructive" busy={remove.isPending}>Delete app</Button>}
        />
      </div>
    </Tray>
  )
}
