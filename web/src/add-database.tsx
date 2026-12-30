import { useMutation, useQuery } from "@tanstack/react-query"
import { type FormEvent, useState } from "react"
import { Link, useNavigate } from "react-router-dom"

import { api, type DatabaseEngineDTO, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { AppSelect } from "@/components/app-select"
import { DatabaseIdentity } from "@/components/database-identity"
import { Facts } from "@/components/facts"
import { Field } from "@/components/field"
import { OptionCards } from "@/components/option-cards"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { StepSlider } from "@/components/step-slider"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { coresText, customSteps, nearestStep, type SizeID, sizeProblem, sizeText } from "@/lib/database-size"
import { errorText, formatSize } from "@/lib/format"
import { projectPath, servicePath, textLink } from "@/lib/links"
import type { ProjectDetail } from "@/lib/services"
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

/** docs/ui-revamp-plan.md, screen 11. There is no form to connect an app: the next page has a URL to copy. */
export function AddDatabase({ project, startIn, back }: { project: ProjectDetail; startIn: string; back: string }) {
  const projectID = project.application.id
  const navigate = useNavigate()
  const refresh = useRefreshServices()
  const catalog = useQuery({ queryKey: queryKeys.databaseEngines, queryFn: ({ signal }) => api.databaseEngines(signal) })
  const storage = useQuery({ queryKey: queryKeys.backupDestinations, queryFn: ({ signal }) => api.backupDestinations(signal) })

  const [engineID, setEngineID] = useState<DatabaseEngineDTO["id"]>()
  const [chosenVersion, setVersion] = useState<string>()
  const [typedName, setName] = useState<string>()
  const [environmentIDs, setEnvironmentIDs] = useState([startIn])
  const [chosenSize, setSize] = useState<SizeID>("development")
  const [custom, setCustom] = useState({ cpu: 1000, memory: 2 * 1024 ** 3 })
  const [wantsBackups, setWantsBackups] = useState(true)
  const [placeID, setPlaceID] = useState<string>()

  const engines = catalog.data?.engines ?? []
  const engine = engines.find(({ id }) => id === engineID) ?? engines.at(0)
  const versions = engine?.versions.filter(({ provisioning_available }) => provisioning_available) ?? []
  const version = versions.find((item) => item.version === chosenVersion) ?? versions.find((item) => item.default) ?? versions.at(0)
  const taken = new Set(project.services.map((service) => service.name.trim().toLowerCase()))
  const name = typedName ?? (engine ? freeName(engine.id, taken) : "")
  const environments = project.environments.filter(({ id }) => environmentIDs.includes(id))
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
  const ready = Boolean(engine && version && name.trim() && !nameError && environments.length && size && !storage.isLoading)

  const create = useMutation({
    mutationFn: () => api.createDatabaseService(projectID, {
      name: name.trim(),
      engine: engine!.id,
      version: version!.version,
      environment_ids: environments.map(({ id }) => id),
      resource_preset: preset!.id,
      ...(own && { custom_cpu_millis: own.cpu, custom_memory_bytes: own.memory }),
      ...(backsUp && { backup_enabled: true, backup_destination_id: place!.id }),
    }),
    onSuccess: async ({ service }) => {
      await refresh()
      const environmentID = environmentIDs.includes(startIn) ? startIn : environments[0].id
      navigate(servicePath({ projectID, environmentID, serviceID: service.id }), { replace: true })
    },
  })

  if (!engine) return (
    <Tray title="Database">
      {catalog.isPending ? <LoadingRows label="Loading the databases" />
        : catalog.isError ? <LoadError what="the databases" onRetry={() => void catalog.refetch()} />
          : <EmptyState>This server offers no databases.</EmptyState>}
    </Tray>
  )

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (ready && !create.isPending) create.mutate()
  }
  const toggle = (id: string, on: boolean) => setEnvironmentIDs(on ? [...environmentIDs, id] : environmentIDs.filter((item) => item !== id))

  return (
    <form onSubmit={submit} className="flex w-full flex-col gap-4">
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

      <Tray title="Environments" aside="each has its own data">
        <div className="grid gap-x-8 p-3.5 sm:grid-cols-2">
          {project.environments.map(({ id, name: label }) => (
            <label key={id} className="flex min-h-11 cursor-pointer items-center justify-between gap-4 text-body font-semibold">
              {label}
              <Switch checked={environmentIDs.includes(id)} onCheckedChange={(on) => toggle(id, on)} />
            </label>
          ))}
          {!environments.length && <p role="alert" className="text-small text-bad sm:col-span-2">Turn on at least one environment.</p>}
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

      {create.isError && <Alert title="The database was not created">{knownErrors[create.error.message] ?? errorText(create.error)}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" busy={create.isPending} disabled={!ready}>Create database</Button>
        <Button asChild variant="quiet"><Link to={project.services.length ? projectPath({ projectID, environmentID: startIn }) : back}>Cancel</Link></Button>
      </div>
    </form>
  )
}
