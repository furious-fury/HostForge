import { useRef, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { APIError, api, queryKeys, type DNSGuidanceDTO } from "@/api"
import {
  ActivityIcon,
  ArrowSquareOutIcon,
  BracketsCurlyIcon,
  DownloadSimpleIcon,
  GlobeIcon,
  KeyIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
  UploadSimpleIcon,
} from "@/components/icons"

import { AppSelect } from "@/components/app-select"
import { ApplicationTabs } from "@/components/application-tabs"
import { ServiceTabs } from "@/components/service-tabs"
import { StatusBadge } from "@/components/status-badge"
import { ConfirmationAction } from "@/components/confirmation-action"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { useToast } from "@/toast-provider"
import { envExample, MAX_ENV_FILE_BYTES, parseEnvFile, type EnvFileEntry } from "@/env-file"

/** Links from the rebuilt pages say which environment they mean. */
function environmentInAddress() {
  return new URLSearchParams(window.location.search).get("environment") ?? "Production"
}

function PageHeader({ title, description, back, children }: { title: string; description: string; back: { label: string; href: string }; children?: React.ReactNode }) {
  void back
  return <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end"><div><h1 className="text-3xl font-semibold tracking-[-0.035em]">{title}</h1><p className="mt-2 text-sm text-muted-foreground">{description}</p></div>{children && <div className="flex w-full flex-row flex-wrap items-center gap-2 sm:ml-auto sm:w-auto sm:flex-nowrap sm:justify-end">{children}</div>}</div>
}

function Panel({ title, subtitle, action, children, className = "" }: { title: string; subtitle?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return <section className={`overflow-hidden rounded-xl border bg-card ${className}`}><header className="flex min-h-14 items-center gap-4 border-b bg-muted/75 px-5 py-3"><div><h2 className="text-sm font-semibold tracking-tight">{title}</h2>{subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}</div>{action && <div className="ml-auto">{action}</div>}</header>{children}</section>
}

function StateCard({ title, description, retry }: { title: string; description: string; retry?: () => unknown }) { return <div className="rounded-xl border bg-card p-10 text-center"><ActivityIcon className="mx-auto text-muted-foreground" size={24} /><p className="mt-3 text-sm font-semibold">{title}</p><p className="mt-1 text-xs text-muted-foreground">{description}</p>{retry && <Button className="mt-4" variant="outline" onClick={retry}>Retry</Button>}</div> }

export function EnvironmentScreen({ scope, applicationID, service = "" }: { scope: "application" | "service"; applicationID: string; service?: string }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [environmentName, setEnvironmentName] = useState(environmentInAddress)
  const [adding, setAdding] = useState(false)
  const [key, setKey] = useState("")
  const [value, setValue] = useState("")
  const [importEntries, setImportEntries] = useState<EnvFileEntry[]>([])
  const [importMessage, setImportMessage] = useState("")
  const fileInput = useRef<HTMLInputElement>(null)
  const applicationQuery = useQuery({ queryKey: queryKeys.application(applicationID), queryFn: ({ signal }) => api.application(applicationID, signal) })
  const environments = applicationQuery.data?.environments || []
  const environment = environments.find((item) => item.name === environmentName) || environments[0]
  const serviceID = scope === "service" ? service : ""
  const variablesQuery = useQuery({ queryKey: queryKeys.variables(applicationID, environment?.id || "", serviceID), queryFn: ({ signal }) => api.environmentVariables(applicationID, environment.id, serviceID, signal), enabled: Boolean(environment) })
  const upsertMutation = useMutation({
    mutationFn: () => api.upsertEnvironmentVariable(applicationID, environment.id, { key, value, ...(serviceID ? { service_id: serviceID } : {}) }),
    onSuccess: async () => { toast(replacing ? `${key} replaced.` : `${key} saved.`); setKey(""); setValue(""); setAdding(false); await queryClient.invalidateQueries({ queryKey: queryKeys.variables(applicationID, environment.id, serviceID) }) },
  })
  const deleteMutation = useMutation({
    mutationFn: (variableID: string) => api.deleteEnvironmentVariable(applicationID, environment.id, variableID),
    onSuccess: async () => queryClient.invalidateQueries({ queryKey: queryKeys.variables(applicationID, environment.id, serviceID) }),
  })
  const importMutation = useMutation({
    mutationFn: async () => {
      const failures: EnvFileEntry[] = []
      for (const entry of importEntries) {
        try { await api.upsertEnvironmentVariable(applicationID, environment.id, { ...entry, ...(serviceID ? { service_id: serviceID } : {}) }) } catch { failures.push(entry) }
      }
      if (failures.length) {
        setImportEntries(failures)
        throw new Error(`Saved ${importEntries.length - failures.length} variables; ${failures.length} failed and remain ready to retry: ${failures.map((entry) => entry.key).join(", ")}`)
      }
    },
    onSuccess: async () => { toast(`${importEntries.length} variables imported.`); setImportMessage(`${importEntries.length} variables imported.`); setImportEntries([]); await queryClient.invalidateQueries({ queryKey: queryKeys.variables(applicationID, environment.id, serviceID) }) },
    onSettled: async () => queryClient.invalidateQueries({ queryKey: queryKeys.variables(applicationID, environment.id, serviceID) }),
  })
  if (applicationQuery.isPending) return <OperationLoading />
  if (applicationQuery.isError) return <OperationError title="Environment configuration could not be loaded" retry={() => applicationQuery.refetch()} />
  if (!environment) return <main className="mx-auto w-full max-w-[1600px] px-4 py-12"><StateCard title="No environments available" description="Create an environment before managing variables." /></main>
  const base = scope === "application" ? "/projects/" + applicationID : "/projects/" + applicationID + "/services/" + service
  const variables = variablesQuery.data?.variables || []
  const replacing = variables.some((item) => item.key === key.trim().toUpperCase())
  function changeEnvironment(next: string) {
    setEnvironmentName(next)
    setAdding(false)
    setKey("")
    setValue("")
    setImportEntries([])
    setImportMessage("")
    importMutation.reset()
  }
  function exportNames() {
    const blob = new Blob([envExample(variables.map((item) => item.key))], { type: "text/plain;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = (serviceID || applicationID) + ".env.example"
    anchor.click()
    URL.revokeObjectURL(url)
  }
  async function readEnvFile(file?: File) {
    if (!file) return
    importMutation.reset()
    if (file.size > MAX_ENV_FILE_BYTES) { setImportEntries([]); setImportMessage("Import rejected: file exceeds 1 MiB."); return }
    const result = parseEnvFile(await file.text())
    if (result.errors.length || !result.entries.length) {
      const details = result.errors.slice(0, 5).map((error) => `${error.line ? `line ${error.line}: ` : ""}${error.message}`)
      const remainder = result.errors.length > details.length ? `, and ${result.errors.length - details.length} more` : ""
      setImportEntries([])
      setImportMessage(result.errors.length ? `Import rejected: ${details.join("; ")}${remainder}.` : "Import rejected: no variables found.")
      return
    }
    setImportEntries(result.entries)
    setImportMessage(`${result.entries.length} validated variables are ready to import.`)
  }
  return <main className="mx-auto w-full max-w-[1600px] px-4 py-7 sm:px-6 lg:px-8 lg:py-9">
    <PageHeader title="Environment" description={scope === "application" ? "Manage encrypted variables inherited by services." : "Manage encrypted overrides for this service."} back={{ label: "Back to overview", href: base }}>
      <AppSelect options={environments.map((item) => item.name)} value={environment?.name || environmentName} onValueChange={changeEnvironment} className="h-9 min-w-36 bg-card text-xs" />
      <Button variant="outline" disabled={!variables.length} onClick={exportNames}><DownloadSimpleIcon />Export names</Button>
      <input ref={fileInput} className="hidden" type="file" accept=".env,text/plain" onChange={(event) => { void readEnvFile(event.target.files?.[0]); event.currentTarget.value = "" }} />
      <Button variant="outline" disabled={!environment || importMutation.isPending} onClick={() => fileInput.current?.click()}><UploadSimpleIcon />Import .env</Button>
      <Button onClick={() => setAdding((current) => !current)}><PlusIcon />Add variable</Button>
    </PageHeader>
    {scope === "application" ? <ApplicationTabs active="Environment" applicationID={applicationID} /> : <ServiceTabs active="Variables" serviceID={service} applicationID={applicationID} />}
    {importMessage && <div className={`mb-5 rounded-xl border p-4 text-xs ${importMutation.isError || importMessage.startsWith("Import rejected") ? "border-destructive/30 bg-destructive/5 text-destructive" : "bg-card text-muted-foreground"}`}>{importMutation.isError ? importMutation.error.message : importMessage}{importEntries.length > 0 && <ConfirmationAction title={`Import ${importEntries.length} encrypted variables?`} description="Existing keys will be replaced. Secret values will be encrypted and never returned by the server." confirmLabel="Import variables" onConfirm={() => importMutation.mutateAsync()} trigger={<Button className="ml-4" size="sm" disabled={importMutation.isPending}>{importMutation.isPending ? "Importing..." : "Confirm import"}</Button>} />}</div>}
    {adding && environment && <Panel title="Add or replace variable" subtitle="Values are encrypted and never returned by the API"><form className="grid gap-4 p-5 sm:grid-cols-[1fr_1.5fr_auto] sm:items-end" onSubmit={(event) => { event.preventDefault(); if (!replacing) upsertMutation.mutate() }}><Field label="Key"><Input value={key} onChange={(event) => setKey(event.target.value.toUpperCase())} placeholder="DATABASE_URL" autoComplete="off" /></Field><Field label="Secret value"><Input type="password" value={value} onChange={(event) => setValue(event.target.value)} placeholder="Enter a new value" autoComplete="new-password" /></Field>{replacing ? <ConfirmationAction title={`Replace ${key}?`} description="The previous secret cannot be recovered. Running containers keep it until the next deployment." confirmLabel="Replace secret" onConfirm={() => upsertMutation.mutateAsync()} trigger={<Button type="button" disabled={!value || upsertMutation.isPending}>{upsertMutation.isPending ? "Saving..." : "Replace variable"}</Button>} /> : <Button type="submit" disabled={!key.trim() || !value || upsertMutation.isPending}>{upsertMutation.isPending ? "Saving..." : "Save variable"}</Button>}</form>{upsertMutation.isError && <p className="border-t px-5 py-3 text-xs text-destructive">{upsertMutation.error.message}</p>}</Panel>}
    <section className={`overflow-hidden rounded-xl border bg-card ${adding ? "mt-5" : ""}`}><header className="flex items-center gap-3 border-b bg-muted/70 px-5 py-4"><BracketsCurlyIcon size={17} /><div><h2 className="text-sm font-semibold">{scope === "application" ? "Shared variables" : "Service overrides"}</h2><p className="mt-0.5 text-xs text-muted-foreground">Only masked secret metadata is visible.</p></div><span className="ml-auto text-xs text-muted-foreground">{variables.length} variables</span></header>
      {variablesQuery.isPending ? <div className="animate-pulse p-6"><div className="h-32 rounded bg-muted" /></div> : variablesQuery.isError ? <div className="p-8 text-center"><p className="text-sm font-semibold">Variables could not be loaded</p><Button className="mt-4" variant="outline" onClick={() => variablesQuery.refetch()}>Retry</Button></div> : variables.length ? <div className="overflow-x-auto"><Table className="w-full min-w-[720px]"><TableHeader><TableRow><TableHead>Key</TableHead><TableHead>Stored value</TableHead><TableHead>Scope</TableHead><TableHead>Last updated</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader><TableBody>{variables.map((variable) => <TableRow key={variable.id}><TableCell className="font-mono text-xs font-semibold">{variable.key}</TableCell><TableCell className="font-mono text-xs text-muted-foreground">******** ({variable.value_last4 || "hidden"})</TableCell><TableCell><Badge variant="secondary">{variable.service_id ? "Service override" : "Project"}</Badge></TableCell><TableCell className="text-xs text-muted-foreground">{new Date(variable.updated_at).toLocaleString()}</TableCell><TableCell className="text-right"><ConfirmationAction title={"Delete " + variable.key + "?"} description="Running containers retain the previous value until redeployed." confirmLabel="Delete variable" destructive onConfirm={() => deleteMutation.mutateAsync(variable.id)} trigger={<Button variant="ghost" size="icon" aria-label={"Delete " + variable.key}><TrashIcon /></Button>} /></TableCell></TableRow>)}</TableBody></Table></div> : <div className="px-6 py-14 text-center"><KeyIcon className="mx-auto text-muted-foreground" size={24} /><p className="mt-3 text-sm font-semibold">No variables in this scope</p></div>}
    </section>
  </main>
}

export function DomainsScreen({ scope, applicationID, service = "" }: { scope: "application" | "service"; applicationID: string; service?: string }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [environmentName, setEnvironmentName] = useState(environmentInAddress)
  const [adding, setAdding] = useState(false)
  const [domainName, setDomainName] = useState("")
  const [targetName, setTargetName] = useState("")
  const [editingID, setEditingID] = useState("")
  const [editingName, setEditingName] = useState("")
  const [editingServiceName, setEditingServiceName] = useState("")
  const [domainNotice, setDomainNotice] = useState("")
  const applicationQuery = useQuery({ queryKey: queryKeys.application(applicationID), queryFn: ({ signal }) => api.application(applicationID, signal) })
  const environments = applicationQuery.data?.environments || []
  const services = applicationQuery.data?.services || []
  const environment = environments.find((item) => item.name === environmentName) || environments[0]
  const scopedServiceID = scope === "service" ? service : ""
  const targetService = scopedServiceID ? services.find((item) => item.id === scopedServiceID) : services.find((item) => item.name === targetName) || services[0]
  const domainQueryKey = queryKeys.domains(applicationID, environment?.id || "", scopedServiceID)
  const domainsQuery = useQuery({ queryKey: domainQueryKey, queryFn: ({ signal }) => api.domains(applicationID, environment.id, scopedServiceID, signal), enabled: Boolean(environment) })
  const createMutation = useMutation({
    mutationFn: () => api.createDomain(applicationID, environment.id, { domain_name: domainName, service_id: targetService!.id }),
    onMutate: () => setDomainNotice(""),
    onSuccess: async () => { const message = domainChangeMessage(`${domainName} added`); toast(message); setDomainNotice(message); setDomainName(""); setAdding(false); await queryClient.invalidateQueries({ queryKey: domainQueryKey }) },
  })
  const deleteMutation = useMutation({
    mutationFn: (domainID: string) => api.deleteDomain(applicationID, environment.id, domainID),
    onMutate: () => setDomainNotice(""),
    onSuccess: async () => { const message = domainChangeMessage("Domain removed"); toast(message); setDomainNotice(message); await queryClient.invalidateQueries({ queryKey: domainQueryKey }) },
  })
  const updateMutation = useMutation({
    mutationFn: () => {
      const serviceID = services.find((item) => item.name === editingServiceName)?.id || scopedServiceID
      if (!serviceID) throw new Error("Select a target service.")
      return api.updateDomain(applicationID, environment.id, editingID, { domain_name: editingName, service_id: serviceID })
    },
    onMutate: () => setDomainNotice(""),
    onSuccess: async () => { const message = domainChangeMessage(`${editingName} updated`); toast(message); setDomainNotice(message); setEditingID(""); setEditingName(""); setEditingServiceName(""); await queryClient.invalidateQueries({ queryKey: domainQueryKey }) },
  })
  const dnsCheckMutation = useMutation({
    mutationFn: () => api.domains(applicationID, environment.id, scopedServiceID, undefined, true),
    onSuccess: (data) => { queryClient.setQueryData(domainQueryKey, data); setDomainNotice("Public DNS checks completed.") },
  })
  if (applicationQuery.isPending) return <OperationLoading />
  if (applicationQuery.isError) return <OperationError title="Domains could not be loaded" retry={() => applicationQuery.refetch()} />
  if (!environment) return <main className="mx-auto w-full max-w-[1600px] px-4 py-12"><StateCard title="No environments available" description="Create an environment before configuring domains." /></main>
  const base = scope === "application" ? "/projects/" + applicationID : "/projects/" + applicationID + "/services/" + service
  const domains = domainsQuery.data?.domains || []
  const customDomains = domains.filter((domain) => domain.kind !== "platform")
  const guidance = domainsQuery.data?.dns_guidance
  const serviceName = (id: string) => services.find((item) => item.id === id)?.name || id
  const mutationError = createMutation.error || updateMutation.error || deleteMutation.error || dnsCheckMutation.error
  function changeDomainEnvironment(next: string) {
    setEnvironmentName(next)
    setAdding(false)
    setEditingID("")
    setDomainNotice("")
    createMutation.reset()
    updateMutation.reset()
    deleteMutation.reset()
    dnsCheckMutation.reset()
  }

  return <main className="mx-auto w-full max-w-[1600px] px-4 py-7 sm:px-6 lg:px-8 lg:py-9">
    <PageHeader title="Domains" description="Manage public Caddy routes for the selected environment." back={{ label: "Back to overview", href: base }}>
      <AppSelect options={environments.map((item) => item.name)} value={environment?.name || environmentName} onValueChange={changeDomainEnvironment} className="h-9 min-w-36 bg-card text-xs" />
      <Button variant="outline" disabled={domainsQuery.isFetching} onClick={() => domainsQuery.refetch()}><ActivityIcon />Refresh</Button>
      <Button variant="outline" disabled={!customDomains.length || dnsCheckMutation.isPending} onClick={() => dnsCheckMutation.mutate()}><GlobeIcon />{dnsCheckMutation.isPending ? "Checking DNS..." : "Check custom DNS"}</Button>
      <Button disabled={!services.length} onClick={() => setAdding((current) => !current)}><PlusIcon />Add domain</Button>
    </PageHeader>
    {scope === "application" ? <ApplicationTabs active="Domains" applicationID={applicationID} /> : <ServiceTabs active="Domains" serviceID={service} applicationID={applicationID} />}
    {domainNotice && <div role="status" className="mb-5 rounded-xl border bg-card px-4 py-3 text-xs text-muted-foreground">{domainNotice}</div>}
    {mutationError && <div role="alert" className="mb-5 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive">{domainMutationError(mutationError)}</div>}
    {customDomains.length > 0 && guidance && <DNSGuidance guidance={guidance} />}
    {adding && environment && <Panel title="Add domain" subtitle="Caddy configuration is validated before the route is accepted">
      <form className="grid gap-4 p-5 sm:grid-cols-[1.5fr_1fr_auto] sm:items-end" onSubmit={(event) => { event.preventDefault(); createMutation.mutate() }}>
        <Field label="Hostname"><Input value={domainName} onChange={(event) => setDomainName(event.target.value.toLowerCase())} placeholder="api.example.com" /></Field>
        <Field label="Target service"><AppSelect options={services.map((item) => item.name)} value={targetService?.name || targetName} onValueChange={setTargetName} disabled={Boolean(scopedServiceID)} className="h-10 w-full bg-background text-xs" /></Field>
        <Button type="submit" disabled={!domainName.trim() || !targetService || createMutation.isPending}>{createMutation.isPending ? "Activating..." : "Add route"}</Button>
      </form>
    </Panel>}
    <section className={`overflow-hidden rounded-xl border bg-card ${adding ? "mt-5" : ""}`}><header className="flex items-center gap-3 border-b bg-muted/70 px-5 py-4"><GlobeIcon size={17} /><div><h2 className="text-sm font-semibold">Configured domains</h2><p className="mt-0.5 text-xs text-muted-foreground">Environment-specific routing and certificate state</p></div><span className="ml-auto text-xs text-muted-foreground">{domains.length} domains</span></header>
      {domainsQuery.isPending ? <div className="animate-pulse p-6"><div className="h-40 rounded bg-muted" /></div> : domainsQuery.isError ? <div className="p-8 text-center"><p className="text-sm font-semibold">Domains could not be loaded</p><Button className="mt-4" variant="outline" onClick={() => domainsQuery.refetch()}>Retry</Button></div> : domains.length ? <div className="overflow-x-auto"><Table className="w-full min-w-[1040px]"><TableHeader><TableRow><TableHead>Domain</TableHead><TableHead>Service</TableHead><TableHead>Environment</TableHead><TableHead>Certificate</TableHead><TableHead>Last update</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader><TableBody>{domains.map((domain) => <TableRow key={domain.id}><TableCell>{editingID === domain.id ? <div className="flex gap-2"><Input value={editingName} onChange={(event) => setEditingName(event.target.value.toLowerCase())} className="h-8 min-w-56 text-xs" /></div> : <div><a href={domain.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs font-semibold hover:underline">{domain.domain_name}<ArrowSquareOutIcon size={12} /></a><p className="mt-1 text-[10px] text-muted-foreground">{domain.kind === "platform" ? "HostForge share URL" : "Custom domain"}</p></div>}</TableCell><TableCell className="text-xs">{editingID === domain.id ? <AppSelect options={services.map((item) => item.name)} value={editingServiceName || serviceName(domain.service_id)} onValueChange={setEditingServiceName} disabled={Boolean(scopedServiceID)} className="h-8 min-w-36" /> : serviceName(domain.service_id)}</TableCell><TableCell className="text-xs text-muted-foreground">{environment?.name}</TableCell><TableCell className="max-w-72"><DomainBadge value={domain.ssl_status === "ACTIVE" ? "Active" : domain.ssl_status === "ERROR" ? "Error" : "Pending" } />{domain.last_cert_message && <p className="mt-1.5 truncate text-[10px] text-muted-foreground" title={domain.last_cert_message}>{domain.last_cert_message}</p>}{domain.cert_checked_at && <p className="mt-1 text-[9px] text-muted-foreground">Checked {new Date(domain.cert_checked_at).toLocaleString()}</p>}</TableCell><TableCell className="text-xs text-muted-foreground">{new Date(domain.updated_at).toLocaleString()}</TableCell><TableCell className="text-right">{domain.kind === "platform" ? <span className="text-[10px] font-medium text-muted-foreground">Managed</span> : editingID === domain.id ? <><Button size="sm" disabled={!editingName.trim() || !editingServiceName || updateMutation.isPending} onClick={() => updateMutation.mutate()}>Save</Button><Button size="sm" variant="ghost" onClick={() => { setEditingID(""); setEditingServiceName("") }}>Cancel</Button></> : <><Button variant="ghost" size="icon" aria-label={"Edit " + domain.domain_name} onClick={() => { setEditingID(domain.id); setEditingName(domain.domain_name); setEditingServiceName(serviceName(domain.service_id)) }}><PencilSimpleIcon /></Button><ConfirmationAction title={"Remove " + domain.domain_name + "?"} description="Caddy will stop routing this hostname after validation succeeds." confirmLabel="Remove domain" destructive onConfirm={() => deleteMutation.mutateAsync(domain.id)} trigger={<Button variant="ghost" size="icon" aria-label={"Remove " + domain.domain_name}><TrashIcon /></Button>} /></>}</TableCell></TableRow>)}</TableBody></Table></div> : <div className="px-6 py-14 text-center"><GlobeIcon className="mx-auto text-muted-foreground" size={24} /><p className="mt-3 text-sm font-semibold">No domains configured</p><p className="mt-1 text-xs text-muted-foreground">A share URL is generated after the first successful deployment. You can also add a custom hostname.</p></div>}
    </section>
  </main>
}

function DomainBadge({ value }: { value: string }) {
  const active = value === "Verified" || value === "Active"
  return <StatusBadge tone={active ? "success" : "warning"} dot>{value}</StatusBadge>
}

function DNSGuidance({ guidance }: { guidance: DNSGuidanceDTO }) {
  const checks = guidance.checks || []
  return <Panel className="mb-5" title="DNS and routing guidance" subtitle={guidance.ipv4 ? `Expected public IPv4: ${guidance.ipv4} (${guidance.ipv4_source})` : "HostForge could not determine an expected public IPv4"}>
    {guidance.message && <p className="border-b bg-amber-50/70 px-5 py-3 text-[11px] text-amber-800 dark:bg-amber-950/20 dark:text-amber-200">{guidance.message}</p>}
    {checks.length > 0 && <div className="divide-y border-b">{checks.map((check) => <div key={check.hostname} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center"><div className="min-w-0"><p className="truncate font-mono text-xs font-semibold">{check.hostname}</p><p className="mt-1 text-[10px] text-muted-foreground">{check.resolved_ipv4.length ? `Resolved: ${check.resolved_ipv4.join(", ")}` : check.status === "unknown" ? "Expected server IP is unavailable." : "No public IPv4 response was returned."}</p></div><StatusBadge className="sm:ml-auto" tone={check.status === "ok" ? "success" : check.status === "pending" ? "warning" : check.status === "lookup_error" ? "error" : "neutral"} dot>{check.status === "ok" ? "DNS matched" : check.status === "pending" ? "Propagation pending" : check.status === "lookup_error" ? "Lookup failed" : "Unknown"}</StatusBadge></div>)}</div>}
    <div className="grid gap-3 p-5 md:grid-cols-2 xl:grid-cols-3">{guidance.records.map((record, index) => <div key={`${record.type}-${record.zone_hint}-${record.name}-${index}`} className="rounded-lg border bg-muted/25 p-3"><div className="flex items-center gap-2"><Badge variant="secondary">{record.type}</Badge><span className="truncate font-mono text-[10px] text-muted-foreground">{record.zone_hint || "DNS zone"}</span></div><dl className="mt-3 grid grid-cols-[4rem_minmax(0,1fr)] gap-x-2 gap-y-1 text-[10px]"><dt className="text-muted-foreground">Name</dt><dd className="truncate font-mono font-semibold">{record.name}</dd><dt className="text-muted-foreground">Value</dt><dd className="truncate font-mono font-semibold" title={record.value}>{record.value}</dd></dl></div>)}</div>
  </Panel>
}

// Route sync is a fire-and-forget reconcile notify (ADR-0002 §6.1), so
// there is no synchronous outcome left to report: the domain change itself
// already committed, and it converges to a live route within one reconcile
// pass rather than failing or rolling back on a Caddy hiccup.
function domainChangeMessage(action: string) {
  return `${action}; Caddy routing updates automatically.`
}

function domainMutationError(error: unknown) {
  if (error instanceof APIError) {
    if (error.code === "managed_domain") return "HostForge share URLs are managed automatically. Add a custom domain instead."
    return error.message.replaceAll("_", " ")
  }
  return error instanceof Error ? error.message : "The domain operation failed."
}

function OperationLoading() {
  return <main className="mx-auto w-full max-w-[1600px] animate-pulse px-4 py-8 sm:px-6 lg:px-8"><div className="mb-7 h-8 w-52 rounded bg-muted" /><div className="h-72 rounded-xl border bg-card" /></main>
}

function OperationError({ title, retry }: { title: string; retry: () => unknown }) {
  return <main className="mx-auto w-full max-w-[1600px] px-4 py-12 sm:px-6 lg:px-8"><StateCard title={title} description="The server did not return the required project or service data." retry={retry} /></main>
}

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block"><span className="mb-2 block text-xs font-semibold">{label}</span>{children}</label> }
