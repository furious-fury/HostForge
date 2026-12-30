import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useState } from "react"
import { Link, useNavigate } from "react-router-dom"

import { api, type DatabaseEngineDTO, type EnvironmentDTO, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { AppSelect } from "@/components/app-select"
import { DatabaseIdentity } from "@/components/database-identity"
import { Facts } from "@/components/facts"
import { Field } from "@/components/field"
import { OptionCards } from "@/components/option-cards"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { StepSlider } from "@/components/step-slider"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { coresText, customSteps, nearestStep, type SizeID, sizeProblem, sizeText } from "@/lib/database-size"
import { errorText, formatSize } from "@/lib/format"
import { servicePath, textLink } from "@/lib/links"
import { useRefreshServices } from "@/project-queries"

const list = new Intl.ListFormat("en")

const knownErrors: Record<string, string> = {
  database_service_name_conflict: "This project already has a service with this name. Choose another name.",
  database_resource_capacity_exceeded: "The server has too little CPU or memory left. Choose a smaller size or fewer environments.",
  database_configuration_invalid: "The name needs a letter or a number.",
  database_backup_policy_creation_failed: "The server could not set up the daily backup. Try again, or turn it off for now.",
  env_encryption_key_missing: "The server has no encryption key, so it cannot keep the password safe. Set HOSTFORGE_ENV_ENCRYPTION_KEY in its config file.",
}

/** The engine is a fine name for most databases, as long as it is free. */
function freeName(engine: string, taken: Set<string>) {
  let name = engine
  for (let number = 2; taken.has(name); number++) name = `${engine}-${number}`
  return name
}

const newProject = "new"

const projectQuery = (id: string) => queryOptions({ queryKey: queryKeys.application(id), queryFn: ({ signal }) => api.application(id, signal) })

/** What the server makes for every new project. */
const firstEnvironments = [{ slug: "production", name: "Production" }, { slug: "staging", name: "Staging" }]

/** The form from the page of all databases, which has no project yet. */
export function AddDatabaseScreen() {
  return <Page narrow><PageHeader title="Add a database" /><AddDatabase cancelTo="/databases" /></Page>
}

type AddDatabaseProps = {
  /** Where the visitor comes from. */
  from?: { projectID: string; environment: EnvironmentDTO }
  cancelTo: string
}

/** docs/ui-revamp-plan.md, screen 11. There is no form to connect an app: the next page has a URL to copy. */
export function AddDatabase({ from, cancelTo }: AddDatabaseProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const refresh = useRefreshServices()
  const catalog = useQuery({ queryKey: queryKeys.databaseEngines, queryFn: ({ signal }) => api.databaseEngines(signal) })
  const storage = useQuery({ queryKey: queryKeys.backupDestinations, queryFn: ({ signal }) => api.backupDestinations(signal) })

  const [engineID, setEngineID] = useState<DatabaseEngineDTO["id"]>()
  const [chosenVersion, setVersion] = useState<string>()
  const [typedName, setName] = useState<string>()
  const [chosenProject, setChosenProject] = useState(from?.projectID)
  const [projectName, setProjectName] = useState("")
  const [madeProject, setMadeProject] = useState<string>()
  // Every project has these, so the choice stays when the project changes.
  const startIn = from?.environment.slug ?? firstEnvironments[0].slug
  const [slugs, setSlugs] = useState([startIn])
  const [chosenSize, setSize] = useState<SizeID>("development")
  const [custom, setCustom] = useState({ cpu: 1000, memory: 2 * 1024 ** 3 })
  const [wantsBackups, setWantsBackups] = useState(true)
  const [placeID, setPlaceID] = useState<string>()

  const projectList = useQuery({ queryKey: queryKeys.applications, queryFn: ({ signal }) => api.applications(signal) })
  const projects = (projectList.data?.applications ?? []).filter(({ id, archived }) => !archived || id === chosenProject)
  // With more than one project, people pick. The form never decides for them.
  const projectID = chosenProject ?? (projects.length > 1 ? "" : projects.at(0)?.id ?? newProject)
  const makesProject = projectID === newProject
  const project = useQuery({ ...projectQuery(projectID), enabled: Boolean(projectID) && !makesProject })

  const engines = catalog.data?.engines ?? []
  const engine = engines.find(({ id }) => id === engineID) ?? engines.at(0)
  const versions = engine?.versions.filter(({ provisioning_available }) => provisioning_available) ?? []
  const version = versions.find((item) => item.version === chosenVersion) ?? versions.find((item) => item.default) ?? versions.at(0)
  const taken = new Set((makesProject ? [] : project.data?.services ?? []).map((service) => service.name.trim().toLowerCase()))
  const name = typedName ?? (engine ? freeName(engine.id, taken) : "")
  const offered = (!makesProject && project.data?.environments) || firstEnvironments
  const environments = offered.filter(({ slug }) => slugs.includes(slug))
  const count = Math.max(1, environments.length)

  const capacity = catalog.data?.resource_capacity
  const room = capacity?.available ? { cpu: capacity.cpu_available_millis, memory: capacity.memory_available_bytes } : undefined
  const presets = (catalog.data?.resource_presets ?? []).map(({ id, name: label, description, ...limits }) => {
    const size = { cpu: limits.cpu_limit_millis, memory: limits.memory_limit_bytes }
    return { id, label, description, size, problem: !engine ? undefined
      // Custom works as long as its smallest step does.
      : id === "custom" ? sizeProblem({ cpu: 100, memory: engine.minimum_memory_bytes }, engine, room, count) : sizeProblem(size, engine, room, count) }
  })
  // The chosen size can be too small for another engine. Take the next one that works.
  const preset = presets.find(({ id, problem }) => id === chosenSize && !problem) ?? presets.find(({ problem }) => !problem)
  const steps = engine && customSteps(engine, room, count)
  const own = preset?.id === "custom" && steps?.cpu.length && steps.memory.length ? { cpu: nearestStep(steps.cpu, custom.cpu), memory: nearestStep(steps.memory, custom.memory) } : undefined
  const size = preset?.id === "custom" ? own : preset?.size

  const places = storage.data?.destinations ?? []
  const place = places.find(({ id }) => id === placeID) ?? places.at(0)
  const backsUp = wantsBackups && Boolean(place)

  const nameError = taken.has(name.trim().toLowerCase()) ? "This project already has a service with this name."
    : name.trim() && !/[a-z0-9]/i.test(name) ? "Use a letter or a number." : undefined
  const projectError = projects.some((item) => item.name.trim().toLowerCase() === projectName.trim().toLowerCase()) ? "You already have a project with this name." : undefined
  const projectReady = makesProject ? Boolean(projectName.trim()) && !projectError : Boolean(project.data)
  const ready = Boolean(projectReady && engine && version && name.trim() && !nameError && environments.length && size && !storage.isLoading)

  const create = useMutation({
    mutationFn: async () => {
      let target = projectID
      if (makesProject) {
        const { application } = await api.createApplication({ name: projectName.trim(), description: "" })
        target = application.id
        // If the database fails, the next try must not make a second project.
        setMadeProject(application.name)
        await queryClient.invalidateQueries({ queryKey: queryKeys.applications })
        setChosenProject(target)
      }
      const { environments: all } = await queryClient.fetchQuery(projectQuery(target))
      const chosen = all.filter(({ slug }) => slugs.includes(slug))
      const { service } = await api.createDatabaseService(target, {
        name: name.trim(),
        engine: engine!.id,
        version: version!.version,
        environment_ids: chosen.map(({ id }) => id),
        resource_preset: preset!.id,
        ...(own && { custom_cpu_millis: own.cpu, custom_memory_bytes: own.memory }),
        ...(backsUp && { backup_enabled: true, backup_destination_id: place!.id }),
      })
      return { projectID: target, serviceID: service.id, environmentID: (chosen.find(({ slug }) => slug === startIn) ?? chosen[0]).id }
    },
    onSuccess: async (made) => {
      await refresh()
      navigate(servicePath(made), { replace: true })
    },
  })

  if (!engine || !projectList.data) return (
    <Tray title="Database">
      {catalog.isPending || projectList.isPending ? <LoadingRows label="Loading the databases" />
        : projectList.isError ? <LoadError what="your projects" onRetry={() => void projectList.refetch()} />
        : catalog.isError ? <LoadError what="the databases" onRetry={() => void catalog.refetch()} />
          : <EmptyState>This server offers no databases.</EmptyState>}
    </Tray>
  )

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (ready && !create.isPending) create.mutate()
  }
  const pickProject = (id: string) => {
    // The picker also calls this when its value changes by itself, after the form made a project.
    if (!id || id === projectID) return
    setChosenProject(id)
    create.reset()
  }
  const toggle = (slug: string, on: boolean) => setSlugs(on ? [...slugs, slug] : slugs.filter((item) => item !== slug))

  return (
    <form onSubmit={submit} className="flex w-full flex-col gap-4">
      <Tray title="Project" aside="each environment has its own data">
        <div className={`grid items-start gap-4 p-3.5 ${makesProject ? "md:grid-cols-2" : ""}`}>
          <Field label="Project" hint="Apps in every project can use the database.">
            {(control) => (
              <AppSelect
                {...control}
                placeholder="Pick a project"
                searchable={projects.length > 8}
                options={[...projects.map(({ id, name: label }) => ({ value: id, label })), { value: newProject, label: "New project", creates: true }]}
                value={projectID}
                onValueChange={pickProject}
                className="w-full"
              />
            )}
          </Field>
          {makesProject && (
            <Field label="Name of the project" error={projectError} hint="The name of your product, such as Shop.">
              {(control) => <Input {...control} value={projectName} onChange={(event) => { setProjectName(event.target.value); create.reset() }} autoComplete="off" />}
            </Field>
          )}
        </div>
        {project.isError && !makesProject
          ? <LoadError what="this project" onRetry={() => void project.refetch()} />
          : (
            <div className="grid gap-x-8 border-t px-3.5 py-2 sm:grid-cols-2">
              {offered.map(({ slug, name: label }) => (
                <label key={slug} className="flex min-h-11 cursor-pointer items-center justify-between gap-4 text-body font-semibold">
                  {label}
                  <Switch checked={slugs.includes(slug)} onCheckedChange={(on) => toggle(slug, on)} />
                </label>
              ))}
              {!environments.length && <p role="alert" className="text-small text-bad sm:col-span-2">Turn on at least one environment.</p>}
            </div>
          )}
      </Tray>

      <Tray title="Database">
        <div className="flex flex-col gap-4 p-3.5">
          <div className="flex flex-col gap-1.5">
            <OptionCards
              label="Database"
              className="grid-cols-2 md:grid-cols-3"
              options={engines.map(({ id, name: label, versions: all }) => ({ value: id, label, mark: <DatabaseIdentity engine={id} label={label} showLabel={false} />, disabled: !all.some(({ provisioning_available }) => provisioning_available) }))}
              value={engine.id}
              onChange={(id) => { setEngineID(id); setVersion(undefined); create.reset() }}
            />
            <p className="text-small text-muted-foreground">{engine.description}</p>
          </div>
          <div className="grid items-start gap-4 md:grid-cols-2">
            <Field label="Name" error={nameError}>
              {(control) => <Input {...control} value={name} onChange={(event) => { setName(event.target.value); create.reset() }} autoCapitalize="none" autoComplete="off" spellCheck={false} />}
            </Field>
            <div className="flex min-w-0 flex-col gap-1.5">
              <p className="text-body font-semibold">Version</p>
              <AppSelect aria-label="Version" options={versions.map((item) => item.version)} value={version?.version} onValueChange={setVersion} className="w-full" />
            </div>
          </div>
        </div>
      </Tray>

      <Tray title="Size" aside={room && `${coresText(Math.floor(room.cpu / 100) * 100)} and ${formatSize(room.memory)} left`}>
        <div className="flex flex-col gap-4 p-3.5">
          <OptionCards
            label="Size"
            className="sm:grid-cols-2"
            options={presets.map(({ id, label, description, size: limits, problem }) => ({ value: id, label, disabled: Boolean(problem), detail: problem ?? (id === "custom" ? "Pick your own CPU and memory." : <><span className="font-mono">{sizeText(limits)}</span><br />{description}</>) }))}
            value={preset?.id}
            onChange={setSize}
          />
          {own && (
            <div className="grid items-start gap-x-8 gap-y-4 md:grid-cols-2">
              <StepSlider label="CPU" steps={steps!.cpu} value={own.cpu} format={coresText} onChange={(cpu) => setCustom({ ...custom, cpu })} />
              <StepSlider label="Memory" steps={steps!.memory} value={own.memory} format={formatSize} onChange={(memory) => setCustom({ ...custom, memory })} />
            </div>
          )}
          {!preset && <p role="alert" className="text-body text-bad">The server has too little CPU or memory left for {engine.name}. Choose fewer environments, or delete a database that you do not need.</p>}
          <p className="text-small text-muted-foreground">These are limits for each environment. HostForge cannot change them later, so choose enough.</p>
        </div>
      </Tray>

      <Tray title="Backups">
        {storage.isPending
          ? <LoadingRows label="Loading your backup storage" />
          : storage.isError
            ? <LoadError what="your backup storage" onRetry={() => void storage.refetch()} />
            : !place
              ? <p className="p-3.5 text-body">You have no backup storage, so nothing can bring lost data back. You can add it in <Link to="/settings" className={textLink}>Settings</Link> now or later.</p>
              : (
                <div className="grid items-start gap-4 p-3.5 md:grid-cols-2">
                  <Field label="Back up every day" hint={wantsBackups ? "At 02:00 UTC. Each backup stays for 30 days. You can change this later." : "Nothing can bring lost data back."}>
                    {(control) => <Switch {...control} checked={wantsBackups} onCheckedChange={setWantsBackups} />}
                  </Field>
                  {backsUp && places.length > 1 && (
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <p className="text-body font-semibold">Goes to</p>
                      <AppSelect aria-label="Goes to" options={places.map(({ id, name: label }) => ({ value: id, label }))} value={place.id} onValueChange={setPlaceID} className="w-full" />
                    </div>
                  )}
                </div>
              )}
      </Tray>

      <Tray title="What you get">
        <Facts items={[
          { label: "Databases", value: environments.length ? `${environments.length}, in ${list.format(environments.map((environment) => environment.name))}` : "None yet" },
          { label: "CPU, at most", value: size && environments.length ? coresText(size.cpu * environments.length) : "Not known yet", mono: true },
          { label: "Memory, at most", value: size && environments.length ? formatSize(size.memory * environments.length) : "Not known yet", mono: true },
          { label: "Disk", value: "Grows with your data" },
          { label: "Who can connect", value: "Apps on this server" },
        ]} />
      </Tray>

      {create.isError && <Alert title="The database was not created">{knownErrors[create.error.message] ?? errorText(create.error)}{madeProject && ` Your new project ${madeProject} is there, and the next try uses it.`}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" busy={create.isPending} disabled={!ready}>Create database</Button>
        <Button asChild variant="quiet"><Link to={cancelTo}>Cancel</Link></Button>
      </div>
    </form>
  )
}
