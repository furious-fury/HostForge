import { useCallback, useEffect, useState } from "react"
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { api, APIError, queryKeys, type DatabaseEngineDTO, type DatabaseResourcePresetDTO, type EnvironmentDTO, type ServiceDTO } from "@/api"
import { Link, useNavigate } from "react-router-dom"
import {
  DatabaseIcon,
  HardDrivesIcon,
} from "@/components/icons"

import { AppSelect } from "@/components/app-select"
import { DatabaseIdentity } from "@/components/database-identity"
import { type InitialDatabaseCredentialProgress } from "@/initial-database-credential-progress"
import { StatusBadge } from "@/components/status-badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { initialAccessKey } from "@/lib/databases"
import { servicePath } from "@/lib/links"

function toInitialCredentialProgress(entries: import("@/api").InitialDatabaseExternalConnectionDTO[]): InitialDatabaseCredentialProgress[] {
  return entries.map((entry) => ({
    environmentId: entry.environment_id,
    environmentName: entry.environment_name,
    connectionId: entry.connection.id,
    operationId: entry.operation.id,
  }))
}

function Panel({ title, subtitle, action, children, className = "" }: { title: string; subtitle?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return <section className={`overflow-hidden rounded-xl border bg-card ${className}`}><header className="flex min-h-14 items-center gap-4 border-b bg-muted/75 px-5 py-3"><div className="min-w-0"><h2 className="text-sm font-semibold tracking-tight">{title}</h2>{subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}</div>{action && <div className="ml-auto">{action}</div>}</header>{children}</section>
}

function databaseCreationError(error: unknown, name: string) {
  if (!(error instanceof APIError)) return error instanceof Error ? error.message : "The database could not be created."
  if (error.code === "database_service_name_conflict" || error.code === "duplicate_service") return `A service named “${name.trim()}” already exists in this project. Choose a different service name.`
  if (error.code === "database_resource_capacity_exceeded") return "The selected environments and resource limits exceed the host's available capacity. Reduce the allocation or free host resources."
  if (error.code === "database_binding_variable_conflict") return "A selected app already uses this connection variable. Confirm replacement or choose another variable name."
  if (error.message && error.message !== error.code) return error.message
  return `The database could not be created: ${error.code.replaceAll("_", " ")}.`
}

function formatMemory(bytes: number) {
  return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

function floorToStep(value: number, step: number) {
  return Math.floor((value + Number.EPSILON) / step) * step
}

function ResourceSlider({ id, label, value, min, max, step, unit, minimumLabel, capacityLabel, disabled, onChange }: {
  id: string
  label: string
  value: number
  min: number
  max: number
  step: number
  unit: string
  minimumLabel?: string
  capacityLabel?: string
  disabled?: boolean
  onChange: (value: number) => void
}) {
  const formattedValue = Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)
  return <div className="rounded-lg border bg-background p-4">
    <div className="mb-4 flex items-center justify-between gap-4"><label id={`${id}-label`} className="text-xs font-semibold">{label}</label><output className="rounded-md border bg-muted/40 px-2.5 py-1 font-mono text-xs font-semibold">{formattedValue} {unit}</output></div>
    <Slider id={id} min={min} max={max} step={step} value={[value]} onValueChange={([nextValue]) => onChange(nextValue)} disabled={disabled} aria-labelledby={`${id}-label`} aria-valuetext={`${formattedValue} ${unit}`} />
    <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-muted-foreground"><span>{min} {unit}</span><span>{max} {unit}</span></div>
    {minimumLabel && <p className="mt-3 text-[10px] text-muted-foreground">{minimumLabel}</p>}
    {capacityLabel && <p className="mt-1 text-[10px] text-muted-foreground">{capacityLabel}</p>}
  </div>
}

function DatabaseWizardConnection({ applicationID, consumer, environmentIDs, variableKey, selected, replaceExisting, onToggle, onReplacementChange, onConflictChange }: {
  applicationID: string
  consumer: ServiceDTO
  environmentIDs: string[]
  variableKey: string
  selected: boolean
  replaceExisting: boolean
  onToggle: () => void
  onReplacementChange: (value: boolean) => void
  onConflictChange: (serviceID: string, conflict: boolean) => void
}) {
  const normalizedKey = variableKey.trim().toUpperCase()
  const variableQueries = useQueries({ queries: environmentIDs.flatMap((environmentID) => [
    { queryKey: queryKeys.variables(applicationID, environmentID, ""), queryFn: ({ signal }: { signal: AbortSignal }) => api.environmentVariables(applicationID, environmentID, "", signal), enabled: selected && Boolean(normalizedKey) },
    { queryKey: queryKeys.variables(applicationID, environmentID, consumer.id), queryFn: ({ signal }: { signal: AbortSignal }) => api.environmentVariables(applicationID, environmentID, consumer.id, signal), enabled: selected && Boolean(normalizedKey) },
  ]) })
  const conflictCount = selected ? variableQueries.filter((query) => query.data?.variables.some((variable) => variable.key === normalizedKey)).length : 0
  const conflict = conflictCount > 0
  useEffect(() => onConflictChange(consumer.id, conflict), [conflict, consumer.id, onConflictChange])
  return <div className={`rounded-lg border bg-background p-4 ${conflict ? "border-amber-500/50" : ""}`}><label className="flex cursor-pointer items-center justify-between gap-4"><span><span className="block text-xs font-semibold">{consumer.name}</span><span className="mt-1 block font-mono text-[10px] text-muted-foreground">{normalizedKey}</span></span><Switch checked={selected} onCheckedChange={onToggle} aria-label={`Connect ${consumer.name}`} /></label>{selected && conflict && <label className="mt-3 flex items-start gap-3 border-t pt-3"><Switch checked={replaceExisting} onCheckedChange={onReplacementChange} aria-label={`Replace existing ${normalizedKey} for ${consumer.name}`} /><span className="text-[10px] leading-4 text-amber-700 dark:text-amber-400"><strong className="block">Existing variable conflict</strong>{normalizedKey} already exists in {conflictCount} selected environment scope{conflictCount === 1 ? "" : "s"}. Confirm that this managed database URL may replace that value for {consumer.name} at deployment time. The saved variable remains unchanged for other services.</span></label>}</div>
}

export function DatabaseServiceWizard({ applicationID, applicationName, environments, services, onBack }: { applicationID: string; applicationName: string; environments: EnvironmentDTO[]; services: ServiceDTO[]; onBack: () => void }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const catalogQuery = useQuery({ queryKey: queryKeys.databaseEngines, queryFn: ({ signal }) => api.databaseEngines(signal) })
  const destinationsQuery = useQuery({ queryKey: queryKeys.backupDestinations, queryFn: ({ signal }) => api.backupDestinations(signal) })
  const [engineID, setEngineID] = useState<DatabaseEngineDTO["id"]>("postgresql")
  const [version, setVersion] = useState("")
  const [databaseName, setDatabaseName] = useState("database")
  const [presetID, setPresetID] = useState<DatabaseResourcePresetDTO["id"]>("development")
  const [customCPU, setCustomCPU] = useState("2")
  const [customMemoryGB, setCustomMemoryGB] = useState("2")
  const [backupEnabled, setBackupEnabled] = useState(false)
  const [backupDestinationID, setBackupDestinationID] = useState("")
  const [selectedEnvironmentIDs, setSelectedEnvironmentIDs] = useState<string[]>(() => environments.map((environment) => environment.id))
  const [consumerServiceIDs, setConsumerServiceIDs] = useState<string[]>([])
	const [replacementServiceIDs, setReplacementServiceIDs] = useState<string[]>([])
	const [conflictingServiceIDs, setConflictingServiceIDs] = useState<string[]>([])
  const [variableKey, setVariableKey] = useState("DATABASE_URL")
  const engines = catalogQuery.data?.engines || []
  const engine = engines.find((candidate) => candidate.id === engineID) || engines[0]
  const availableVersions = engine?.versions.filter((candidate) => candidate.provisioning_available) || []
  const selectedVersion = availableVersions.some((candidate) => candidate.version === version) ? version : availableVersions.find((candidate) => candidate.default)?.version || availableVersions[0]?.version || ""
  const presets = catalogQuery.data?.resource_presets || []
	const destinations = destinationsQuery.data?.destinations || []
	const backupDestination = destinations.find((item) => item.id === backupDestinationID) || destinations[0]
  const selectedPreset = presets.find((candidate) => candidate.id === presetID)
  const preset = selectedPreset && (selectedPreset.id === "custom" || selectedPreset.memory_limit_bytes >= (engine?.minimum_memory_bytes || 0)) ? selectedPreset : presets.find((candidate) => candidate.id !== "custom" && candidate.memory_limit_bytes >= (engine?.minimum_memory_bytes || 0))
  const capacity = catalogQuery.data?.resource_capacity
  const capacityAvailable = capacity?.available === true
  const instanceCount = Math.max(1, selectedEnvironmentIDs.length)
  const minimumMemoryGB = (engine?.minimum_memory_bytes || 512 * 1024 ** 2) / 1024 ** 3
  const availableCPUPerInstance = capacityAvailable ? capacity.cpu_available_millis / 1000 / instanceCount : 32
  const availableMemoryPerInstanceGB = capacityAvailable ? capacity.memory_available_bytes / 1024 ** 3 / instanceCount : 256
  const customCPUCapacityValid = !capacityAvailable || availableCPUPerInstance >= 0.1
  const customMemoryCapacityValid = !capacityAvailable || availableMemoryPerInstanceGB >= minimumMemoryGB
  const customCPUMax = capacityAvailable ? Math.max(0.1, floorToStep(Math.min(32, availableCPUPerInstance), 0.1)) : 32
  const customMemoryMax = capacityAvailable ? Math.max(minimumMemoryGB, floorToStep(Math.min(256, availableMemoryPerInstanceGB), 0.5)) : 256
  const effectiveCustomCPU = Math.min(customCPUMax, Math.max(0.1, Number(customCPU)))
  const effectiveCustomMemoryGB = Math.min(customMemoryMax, Math.max(minimumMemoryGB, Number(customMemoryGB)))
  const effectiveCPUMillis = preset?.id === "custom" ? Math.round(effectiveCustomCPU * 1000) : preset?.cpu_limit_millis || 0
  const effectiveMemoryBytes = preset?.id === "custom" ? Math.round(effectiveCustomMemoryGB * 1024 ** 3) : preset?.memory_limit_bytes || 0
  const customResourcesValid = preset?.id !== "custom" || customCPUCapacityValid && customMemoryCapacityValid
  const nameConflict = Boolean(databaseName.trim()) && services.some((service) => service.name.trim().toLowerCase() === databaseName.trim().toLowerCase())
  const createMutation = useMutation({
    mutationFn: () => api.createDatabaseService(applicationID, {
      name: databaseName,
      engine: engineID,
      version: selectedVersion,
      environment_ids: selectedEnvironmentIDs,
      resource_preset: preset?.id || presetID,
	  custom_cpu_millis: preset?.id === "custom" ? Math.round(effectiveCustomCPU * 1000) : undefined,
	  custom_memory_bytes: preset?.id === "custom" ? Math.round(effectiveCustomMemoryGB * 1024 ** 3) : undefined,
	  backup_enabled: backupEnabled,
	  backup_destination_id: backupEnabled ? backupDestination?.id : undefined,
      connections: consumerServiceIDs.map((serviceID) => ({ service_id: serviceID, variable_key: variableKey, replace_existing: conflictingServiceIDs.includes(serviceID) && replacementServiceIDs.includes(serviceID) })),
    }),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.application(applicationID) })
      const initialExternalConnections = toInitialCredentialProgress(result.initial_external_connections || [])
      if (initialExternalConnections.length > 0) sessionStorage.setItem(initialAccessKey(result.service.id), JSON.stringify(initialExternalConnections))
      navigate(servicePath({ projectID: applicationID, environmentID: result.instances[0].environment_id, serviceID: result.service.id }), { state: { initialExternalConnections, initialExternalConnectionErrors: result.initial_external_connection_errors || [] } })
    },
  })
  const setConnectionConflict = useCallback((serviceID: string, conflict: boolean) => {
    setConflictingServiceIDs((current) => conflict ? current.includes(serviceID) ? current : [...current, serviceID] : current.filter((id) => id !== serviceID))
  }, [])
  if (catalogQuery.isPending) return <section className="h-96 animate-pulse rounded-xl border bg-card" />
  if (catalogQuery.isError) return <section className="rounded-xl border bg-card p-10 text-center"><DatabaseIcon className="mx-auto text-muted-foreground" size={26} /><h2 className="mt-3 text-sm font-semibold">Database catalog could not be loaded</h2><p className="mt-1 text-xs text-muted-foreground">Retry after checking the HostForge server.</p><Button className="mt-4" variant="outline" onClick={() => catalogQuery.refetch()}>Retry</Button></section>
  if (!engine) return <section className="rounded-xl border bg-card p-10 text-center text-xs text-muted-foreground">No database engines are available.</section>
  const toggleEnvironment = (environmentID: string) => setSelectedEnvironmentIDs((current) => current.includes(environmentID) ? current.filter((id) => id !== environmentID) : [...current, environmentID])
  const toggleConsumer = (serviceID: string) => {
    setConsumerServiceIDs((current) => current.includes(serviceID) ? current.filter((id) => id !== serviceID) : [...current, serviceID])
    setReplacementServiceIDs((current) => current.filter((id) => id !== serviceID))
  }
  return <div className="space-y-5">
    <Panel title="Database engine" subtitle="HostForge controls tested versions, ports, and persistent data paths">
      <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-3">{engines.map((candidate) => { const available = candidate.versions.some((item) => item.provisioning_available); return <button key={candidate.id} type="button" disabled={!available} onClick={() => { setEngineID(candidate.id); setVersion(""); setVariableKey(candidate.connection_variable); setCustomMemoryGB((current) => String(Math.max(Number(current), candidate.minimum_memory_bytes / 1024 ** 3))) }} className={`rounded-lg border p-4 text-left transition disabled:cursor-not-allowed disabled:opacity-50 ${candidate.id === engine.id ? "border-primary bg-primary/10 ring-2 ring-primary/15" : "bg-background hover:bg-muted/40"}`}><span className="flex items-start gap-3"><DatabaseIdentity engine={candidate.id} label={candidate.name} showLabel={false} iconClassName="size-11 bg-card" imageClassName="size-8" /><span className="min-w-0 flex-1"><span className="flex items-center justify-between gap-2 text-xs font-semibold">{candidate.name}{!available && <StatusBadge tone="neutral">Next</StatusBadge>}</span><span className="mt-1 block text-[10px] font-medium text-muted-foreground">{candidate.category} · :{candidate.internal_port}</span></span></span><span className="mt-3 block text-[11px] leading-5 text-muted-foreground">{candidate.description}</span></button> })}</div>
      <div className="grid gap-5 border-t p-5 sm:grid-cols-3"><Field label="Service name"><Input aria-label="Service name" value={databaseName} onChange={(event) => { setDatabaseName(event.target.value); createMutation.reset() }} aria-invalid={nameConflict} aria-describedby={nameConflict ? "database-name-error" : undefined} placeholder="database" />{nameConflict && <span id="database-name-error" role="alert" className="mt-1.5 block text-[10px] text-destructive">A service with this name already exists in this project. Choose a different name.</span>}</Field><Field label="Version"><AppSelect options={availableVersions.map((item) => item.version)} value={selectedVersion} onValueChange={setVersion} className="h-10 w-full bg-background text-xs" /></Field><Field label="Connection variable"><Input value={variableKey} onChange={(event) => setVariableKey(event.target.value.toUpperCase())} /></Field></div>
    </Panel>
    <Panel title="Environment isolation" subtitle="Each selected environment receives its own container, volume, credentials, and private network identity">
      <div className="grid gap-3 p-5 sm:grid-cols-2">{environments.map((environment) => <label key={environment.id} className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border bg-background p-4"><span><span className="block text-xs font-semibold">{environment.name}</span><span className="mt-1 block text-[11px] text-muted-foreground">{environment.kind === "production" ? "Production data" : "Non-production data"} remains isolated.</span></span><Switch checked={selectedEnvironmentIDs.includes(environment.id)} onCheckedChange={() => toggleEnvironment(environment.id)} aria-label={`Create ${environment.name} database`} /></label>)}</div>
    </Panel>
    <Panel title="Resources" subtitle={`Choose limits for each ${engine.name} instance`}>
      <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-4">{presets.map((candidate) => { const custom = candidate.id === "custom"; const belowEngineMinimum = !custom && candidate.memory_limit_bytes < engine.minimum_memory_bytes; const exceedsCapacity = capacityAvailable && !custom && (candidate.cpu_limit_millis * instanceCount > capacity.cpu_available_millis || candidate.memory_limit_bytes * instanceCount > capacity.memory_available_bytes); const unavailable = belowEngineMinimum || exceedsCapacity; return <button key={candidate.id} type="button" disabled={unavailable} onClick={() => setPresetID(candidate.id)} className={`rounded-lg border p-4 text-left transition disabled:cursor-not-allowed disabled:opacity-45 ${candidate.id === preset?.id ? "border-primary bg-primary/10 ring-2 ring-primary/15" : "bg-background hover:bg-muted/40"}`}><span className="text-xs font-semibold">{candidate.name}</span><span className="mt-1 block text-[10px] font-medium text-muted-foreground">{custom ? "Set exact limits" : `${candidate.cpu_limit_millis / 1000} vCPU · ${formatMemory(candidate.memory_limit_bytes)}`}</span><span className="mt-2 block text-[11px] leading-5 text-muted-foreground">{candidate.description}</span>{belowEngineMinimum && <span className="mt-2 block text-[10px] text-destructive">Below the {formatMemory(engine.minimum_memory_bytes)} engine minimum</span>}{exceedsCapacity && <span className="mt-2 block text-[10px] text-destructive">Exceeds current host capacity for {instanceCount} instance{instanceCount === 1 ? "" : "s"}</span>}</button> })}</div>
	  {preset?.id === "custom" && <div className="grid gap-5 border-t bg-muted/10 p-5 sm:grid-cols-2"><ResourceSlider id="database-custom-cpu" label="CPU allocation" value={effectiveCustomCPU} min={0.1} max={customCPUMax} step={0.1} unit="vCPU" disabled={!customCPUCapacityValid} capacityLabel={capacityAvailable ? `${(capacity.cpu_available_millis / 1000).toFixed(1)} allocatable vCPU remains across ${instanceCount} selected environment${instanceCount === 1 ? "" : "s"}.` : "Host capacity is unavailable; the server validates this value before provisioning."} onChange={(value) => setCustomCPU(String(value))} /><ResourceSlider id="database-custom-memory" label="Memory allocation" value={effectiveCustomMemoryGB} min={minimumMemoryGB} max={customMemoryMax} step={0.5} unit="GB" disabled={!customMemoryCapacityValid} minimumLabel={`Minimum for ${engine.name}: ${formatMemory(engine.minimum_memory_bytes)}`} capacityLabel={capacityAvailable ? `${formatMemory(capacity.memory_available_bytes)} allocatable memory remains across ${instanceCount} selected environment${instanceCount === 1 ? "" : "s"}.` : "Host capacity is unavailable; the server validates this value before provisioning."} onChange={(value) => setCustomMemoryGB(String(value))} /></div>}
      {preset?.id === "custom" && capacityAvailable && (!customCPUCapacityValid || !customMemoryCapacityValid) && <div role="alert" className="border-t px-5 py-3 text-xs text-destructive">The host does not currently have enough allocatable resources for {instanceCount} {engine.name} instance{instanceCount === 1 ? "" : "s"}. Reduce the selected environments or free host capacity.</div>}
    </Panel>
    <Panel title="App connections" subtitle="HostForge injects the private connection URL when these services are next deployed">
      {services.filter((service) => service.service_type === "application").length ? <div className="grid gap-3 p-5 sm:grid-cols-2">{services.filter((service) => service.service_type === "application").map((service) => <DatabaseWizardConnection key={service.id} applicationID={applicationID} consumer={service} environmentIDs={selectedEnvironmentIDs} variableKey={variableKey || engine.connection_variable} selected={consumerServiceIDs.includes(service.id)} replaceExisting={replacementServiceIDs.includes(service.id)} onToggle={() => toggleConsumer(service.id)} onReplacementChange={(value) => setReplacementServiceIDs((current) => value ? current.includes(service.id) ? current : [...current, service.id] : current.filter((id) => id !== service.id))} onConflictChange={setConnectionConflict} />)}</div> : <div className="p-5 text-xs text-muted-foreground">No apps are available yet. You can attach this database later.</div>}
    </Panel>
	<Panel title="Backups" subtitle="Optionally enable a daily encrypted backup policy for every selected environment">
	  {destinations.length ? <div className="grid gap-4 p-5 sm:grid-cols-[minmax(0,1fr)_auto]"><Field label="Backup destination"><AppSelect options={destinations.map((item) => item.name)} value={backupDestination?.name || ""} onValueChange={(name) => setBackupDestinationID(destinations.find((item) => item.name === name)?.id || "")} disabled={!backupEnabled} className="h-10 w-full bg-background text-xs" /></Field><label className="flex items-center gap-3 self-end rounded-lg border bg-background px-4 py-2.5"><span className="text-xs font-semibold">Daily at 02:00 UTC</span><Switch checked={backupEnabled} onCheckedChange={setBackupEnabled} aria-label="Enable daily database backups" /></label></div> : <div className="p-5"><p className="text-xs font-semibold">No backup destination connected</p><p className="mt-1 text-[11px] text-muted-foreground">You can create the database now, then connect Cloudflare R2 or generic S3 and enable backups from its detail page.</p><Button asChild className="mt-3" size="sm" variant="outline"><Link to="/settings">Connect backup storage</Link></Button></div>}
	</Panel>
    <Panel title="Review" subtitle="Host allocation and persistent resources created by this request"><div className="grid grid-cols-2 gap-px bg-border sm:grid-cols-4"><RuntimeValue label="Instances" value={String(selectedEnvironmentIDs.length)} /><RuntimeValue label="Persistent volumes" value={String(selectedEnvironmentIDs.length)} /><RuntimeValue label="Total CPU limit" value={`${(effectiveCPUMillis * selectedEnvironmentIDs.length / 1000).toFixed(1)} vCPU`} /><RuntimeValue label="Total memory limit" value={formatMemory(effectiveMemoryBytes * selectedEnvironmentIDs.length)} /></div><div className="border-t px-5 py-4 text-[11px] leading-5 text-muted-foreground">{consumerServiceIDs.length ? `${consumerServiceIDs.length} app${consumerServiceIDs.length === 1 ? "" : "s"} will receive ${variableKey || engine.connection_variable} independently in each selected environment.` : "No app connection will be created yet."} {backupEnabled && backupDestination ? `Daily encrypted backups will use ${backupDestination.name}.` : "Remote backups can be configured later, but this database is not protected from VPS loss until then."}</div></Panel>
    <section className="rounded-xl border border-dashed bg-muted/20 p-5"><div className="flex items-start gap-3"><HardDrivesIcon className="mt-0.5 text-muted-foreground" size={19} /><div><h2 className="text-xs font-semibold">{engine.public_access_available ? "Public credentials included" : "Private by default"}</h2>{engine.public_access_available ? <p className="mt-1 text-[11px] leading-5 text-muted-foreground">HostForge will provision one isolated read/write PostgreSQL URL per selected environment, restrict it to your current public IP, and show every credential when setup completes. Data volumes are retained for seven days after deletion.</p> : <p className="mt-1 text-[11px] leading-5 text-muted-foreground">{applicationName} will receive {selectedEnvironmentIDs.length} isolated {engine.name} instance{selectedEnvironmentIDs.length === 1 ? "" : "s"}. No database port is published to the internet. Data volumes are retained for seven days after deletion.</p>}</div></div></section>
    {createMutation.isError && <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-xs text-destructive">{databaseCreationError(createMutation.error, databaseName)}</div>}
    <div className="flex justify-end gap-2"><Button type="button" variant="quiet" onClick={onBack}>Change service type</Button><Button type="button" onClick={() => createMutation.mutate()} disabled={!databaseName.trim() || nameConflict || !selectedVersion || !selectedEnvironmentIDs.length || !preset || !customResourcesValid || backupEnabled && !backupDestination || conflictingServiceIDs.some((id) => consumerServiceIDs.includes(id) && !replacementServiceIDs.includes(id)) || createMutation.isPending}><DatabaseIcon />{createMutation.isPending ? "Queuing database..." : "Create database"}</Button></div>
  </div>
}

function RuntimeValue({ label, value }: { label: string; value: string }) {
  return <div className="bg-card p-4"><p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p><p className="mt-2 break-all font-mono text-xs font-medium">{value}</p></div>
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="mb-2 block text-xs font-semibold">{label}</span>{children}</label>
}
