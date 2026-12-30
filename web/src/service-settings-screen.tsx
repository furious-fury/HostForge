import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useState } from "react"
import { Link, useNavigate } from "react-router-dom"

import { api, queryKeys, type ServiceDTO, type ServiceEnvironmentDTO } from "@/api"
import { AppSelect } from "@/components/app-select"
import { ConfirmationAction } from "@/components/confirmation-action"
import { Facts } from "@/components/facts"
import { Field } from "@/components/field"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { errorText } from "@/lib/format"
import { type ServicePlace, textLink } from "@/lib/links"
import type { ServiceRow } from "@/lib/services"
import { useConnectedDatabases, useRefreshServices } from "@/project-queries"
import { ServicePage, type ServicePageData } from "@/service-page"
import { DeployToUse, Repository } from "@/service-parts"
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
      <BuildAndRun service={service} onSaved={saved} />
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

function SaveRow({ busy, changed, valid = true, error, onReset }: { busy: boolean; changed: boolean; valid?: boolean; error: Error | null; onReset: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t p-3.5">
      <Button type="submit" variant="outline" busy={busy} disabled={!changed || !valid}>Save</Button>
      {changed && <Button type="button" variant="ghost" disabled={busy} onClick={onReset}>Undo changes</Button>}
      {error && <p role="alert" className="w-full text-body text-bad">Not saved. {knownErrors[error.message] ?? errorText(error)}</p>}
    </div>
  )
}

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
        <SaveRow busy={save.isPending} changed={branch !== saved.branch || auto_deploy !== saved.auto_deploy} valid={Boolean(branch)} error={save.error} onReset={() => { save.reset(); setDraft({}) }} />
      </form>
    </Tray>
  )
}

type BuildSettings = Pick<ServiceDTO, "name" | "root_directory" | "runtime" | "internal_port" | "install_cmd" | "build_cmd" | "start_cmd" | "health_check_path">

const runtimes = [{ value: "auto", label: "Work it out" }, { value: "bun", label: "Bun" }]
const worksItOut = "HostForge works it out"

function BuildAndRun({ service, onSaved }: { service: ServiceDTO; onSaved: () => void }) {
  const toast = useToast()
  const refresh = useRefreshServices()
  // Text, so a field can be empty while you type.
  const [draft, setDraft] = useState<Partial<Record<keyof BuildSettings, string>>>({})
  const changes = Object.fromEntries(Object.entries(draft).filter(([key, value]) => value.trim() !== String(service[key as keyof BuildSettings])))
  const value = (key: keyof BuildSettings) => draft[key] ?? String(service[key])
  const port = Number(value("internal_port"))
  const errors = {
    name: value("name").trim() ? undefined : "The app needs a name.",
    port: Number.isInteger(port) && port >= 1 && port <= 65_535 ? undefined : "Use a number from 1 to 65535.",
    path: !("health_check_path" in changes) || value("health_check_path").trim().startsWith("/") ? undefined : "Start with a slash, such as /health.",
  }
  const save = useMutation({
    mutationFn: () => {
      const { internal_port, ...text } = Object.fromEntries(Object.entries(changes).map(([key, item]) => [key, item.trim()]))
      return api.updateService(service.id, { ...text, ...(internal_port && { internal_port: Number(internal_port) }) })
    },
    onSuccess: async () => {
      toast("Settings saved.")
      // A new name does not need a deploy.
      if (Object.keys(changes).some((key) => key !== "name")) onSaved()
      await refresh()
      setDraft({})
    },
  })
  const field = (key: keyof BuildSettings, label: string, more: { hint?: string; error?: string; placeholder?: string; mono?: boolean; numeric?: boolean } = {}) => (
    <Field label={label} hint={more.hint} error={more.error}>
      {(control) => <Input {...control} value={value(key)} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} placeholder={more.placeholder} inputMode={more.numeric ? "numeric" : undefined} autoCapitalize="none" autoComplete="off" spellCheck={false} className={more.mono === false ? undefined : "font-mono"} />}
    </Field>
  )

  return (
    <Tray title="Build and run" aside="the same in every environment">
      <form onSubmit={(event: FormEvent) => { event.preventDefault(); save.mutate() }}>
        <div className="border-b"><Facts items={[{ label: "Repository", mono: true, value: <Repository url={service.repo_url} /> }, { label: "To use another repository", value: "Add a new service" }]} /></div>
        <div className="grid items-start gap-4 p-3.5 md:grid-cols-2">
          {field("name", "Name", { error: errors.name, mono: false })}
          {field("root_directory", "Root folder", { placeholder: "The top of the repository", hint: "Only for a repository with more than one app." })}
          <div className="flex min-w-0 flex-col gap-1.5">
            <p className="text-body font-semibold">Runtime</p>
            <AppSelect aria-label="Runtime" options={runtimes} value={value("runtime")} onValueChange={(runtime) => setDraft({ ...draft, runtime })} className="w-full" />
          </div>
          {field("internal_port", "Port", { error: errors.port, numeric: true, hint: "Your app listens here. It also gets this number as PORT." })}
          {field("install_cmd", "Install command", { placeholder: worksItOut })}
          {field("build_cmd", "Build command", { placeholder: worksItOut })}
          {field("start_cmd", "Start command", { placeholder: worksItOut })}
          {field("health_check_path", "Health check path", { error: errors.path, hint: "A new version goes live only when this path answers." })}
        </div>
        <SaveRow busy={save.isPending} changed={Object.keys(changes).length > 0} valid={!errors.name && !errors.port && !errors.path} error={save.error} onReset={() => { save.reset(); setDraft({}) }} />
      </form>
    </Tray>
  )
}

function Databases({ project, place, environment }: { project: ServicePageData["project"]; place: ServicePlace; environment: string }) {
  const { connected, isPending, isError, refetch } = useConnectedDatabases(project, place.environmentID, place.serviceID)
  const settings = (id: string) => `/projects/${place.projectID}/services/${id}/settings`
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
        <p className="max-w-prose min-w-0 flex-1 basis-64">Deletes {service.name} in {places}, with its deployments, logs, domains and variables. Your repository and your databases stay.</p>
        <ConfirmationAction
          destructive
          title={`Delete ${service.name}?`}
          description={`The app stops in ${places}. Its deployments, logs, domains and variables are gone, and nobody can get them back.`}
          confirmLabel="Delete app"
          confirmationText={service.name}
          onConfirm={() => remove.mutate()}
          trigger={<Button variant="destructive" busy={remove.isPending}>Delete app</Button>}
        />
      </div>
    </Tray>
  )
}
