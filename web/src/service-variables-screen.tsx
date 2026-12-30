import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { Link } from "react-router-dom"

import { api, type EnvironmentVariableDTO, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { ConfirmationAction } from "@/components/confirmation-action"
import { CopyButton } from "@/components/copy-button"
import { DataTable } from "@/components/data-table"
import { PencilSimpleIcon, PlusIcon, TrashIcon, UploadSimpleIcon } from "@/components/icons"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { When } from "@/components/when"
import { envExample, type EnvFileEntry } from "@/env-file"
import { isRunning } from "@/lib/deployments"
import { errorText } from "@/lib/format"
import { type ServicePlace, textLink } from "@/lib/links"
import { savedValue } from "@/lib/variables"
import { type ConnectedDatabase, useConnectedDatabases } from "@/project-queries"
import { ServicePage, type ServicePageData } from "@/service-page"
import { DeployToUse } from "@/service-parts"
import { useToast } from "@/toast-provider"
import { ImportForm, VariableForm } from "@/variable-parts"

/** docs/ui-revamp-plan.md, screen 17. */
export function ServiceVariablesScreen({ place }: { place: ServicePlace }) {
  return <ServicePage place={place} tab="Variables">{(data) => <Variables key={place.environmentID} {...data} />}</ServicePage>
}

type VariableRow = {
  key: string
  name: string
  from: "app" | "shared" | ConnectedDatabase
  /** Who sets this name in its place. */
  replacedBy?: string
  saved?: EnvironmentVariableDTO
}

/** The server uses shared values first, then the ones of the app, then databases. */
function variableRows(own: EnvironmentVariableDTO[], shared: EnvironmentVariableDTO[], databases: ConnectedDatabase[]): VariableRow[] {
  const database = (name: string) => databases.find((item) => item.replaces && item.variable === name)?.name
  return [
    ...own.map((saved): VariableRow => ({ key: saved.id, name: saved.key, from: "app", saved, replacedBy: database(saved.key) })),
    ...shared.map((saved): VariableRow => ({ key: saved.id, name: saved.key, from: "shared", saved, replacedBy: database(saved.key) ?? (own.some(({ key }) => key === saved.key) ? "this app" : undefined) })),
    ...databases.map((item): VariableRow => ({ key: `${item.id}/${item.variable}`, name: item.variable, from: item })),
  ].sort((a, b) => a.name.localeCompare(b.name))
}

type OpenForm = { kind: "add" } | { kind: "replace"; name: string } | { kind: "import" }

function Variables({ project, place, environment, row, state, latest }: ServicePageData) {
  const { projectID, environmentID, serviceID } = place
  const toast = useToast()
  const queryClient = useQueryClient()
  const ownKey = queryKeys.variables(projectID, environmentID, serviceID)
  const own = useQuery({ queryKey: ownKey, queryFn: ({ signal }) => api.environmentVariables(projectID, environmentID, serviceID, signal) })
  const shared = useQuery({ queryKey: queryKeys.variables(projectID, environmentID), queryFn: ({ signal }) => api.environmentVariables(projectID, environmentID, "", signal) })
  const databases = useConnectedDatabases(project, environmentID, serviceID)
  const [form, setForm] = useState<OpenForm>()
  // A deleted value leaves no time behind, so remember which deploy still has it.
  const [deletedAfter, setDeletedAfter] = useState<string>()
  const refresh = () => queryClient.invalidateQueries({ queryKey: ownKey })

  const remove = useMutation({
    mutationFn: ({ id }: EnvironmentVariableDTO) => api.deleteEnvironmentVariable(projectID, environmentID, id),
    onSuccess: async (_, { key }) => { toast(`${key} deleted.`); setDeletedAfter(row.lastDeployment?.id); await refresh() },
    onError: (error, { key }) => toast(`Could not delete ${key}. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })

  const queries = [own, shared, databases]
  if (queries.some((query) => query.isError)) return <Tray title="Variables"><LoadError what="the variables" onRetry={() => queries.forEach((query) => query.isError && void query.refetch())} /></Tray>
  if (!own.data || !shared.data || databases.isPending) return <Tray title="Variables"><LoadingRows label="Loading the variables" rows={4} /></Tray>

  const ownVariables = own.data.variables
  const saved = [...ownVariables, ...shared.data.variables]
  const rows = variableRows(ownVariables, shared.data.variables, databases.connected)
  const clashes = databases.connected.filter((item) => !item.replaces && saved.some(({ key }) => key === item.variable))
  const values = latest.find(isRunning) ?? state?.active_deployment
  const changed = values && (saved.some((item) => Date.parse(item.updated_at) > Date.parse(values.created_at)) || (deletedAfter !== undefined && deletedAfter === row.lastDeployment?.id))
  const close = () => setForm(undefined)
  const save = async (entries: EnvFileEntry[]) => {
    const failed: string[] = []
    for (const entry of entries) {
      try {
        await api.upsertEnvironmentVariable(projectID, environmentID, { ...entry, service_id: serviceID })
      } catch (error) {
        failed.push(`${entry.key}: ${saveError(error as Error)}`)
      }
    }
    await refresh()
    if (failed.length) throw new Error(failed.join(" "))
    toast(entries.length === 1 ? `${entries[0].key} saved.` : `${entries.length} variables saved.`)
    close()
  }

  const columns = [
    { label: "Name", render: (item: VariableRow) => <span className="font-mono text-small wrap-anywhere">{item.name}</span> },
    { label: "Value", render: (item: VariableRow) => item.saved ? savedValue(item.saved) : "Private address", mono: true },
    { label: "From", render: ({ from, replacedBy }: VariableRow) => <>{from === "app" ? "This app" : from === "shared" ? "Shared" : from.name}{replacedBy && <span className="block text-small">Not used: {replacedBy} sets it</span>}</> },
    { label: "Changed", render: (item: VariableRow) => item.saved ? <When at={item.saved.updated_at} /> : "By HostForge", mono: true },
    { label: "Actions", render: ({ from, name, saved: variable }: VariableRow) => variable && from === "app"
      ? (
        <span className="flex justify-end md:-mx-3 md:-my-1.5 md:justify-start">
          <Button variant="ghost" size="icon" title="Replace" aria-label={`Replace ${name}`} onClick={() => setForm({ kind: "replace", name })}><PencilSimpleIcon /></Button>
          <ConfirmationAction destructive title={`Delete ${name}?`} description="HostForge cannot get the value back. The running app keeps it until the next deploy." confirmLabel="Delete" onConfirm={() => remove.mutate(variable)} trigger={<Button variant="ghost" size="icon" title="Delete" aria-label={`Delete ${name}`} disabled={remove.isPending}><TrashIcon /></Button>} />
        </span>
      )
      : <Link to={from === "shared" ? `/projects/${projectID}/environment?environment=${encodeURIComponent(environment)}` : databaseSettings(projectID, (from as ConnectedDatabase).id)} aria-label={`Change ${name}`} className={`${textLink} inline-flex items-center max-md:min-h-11`}>Change</Link> },
  ]

  return (
    <>
      {clashes.map((item) => (
        <Alert key={item.id} title={`${item.variable} is set twice`} action={<Button asChild variant="outline"><Link to={databaseSettings(projectID, item.id)}>Open {item.name}</Link></Button>}>
          The database {item.name} sets it, and so does a variable. The next deploy fails. Delete the variable, or let the database replace it.
        </Alert>
      ))}
      {changed && <DeployToUse row={row} what="variables" />}
      {form?.kind === "import" && <ImportForm existing={ownVariables} onSave={save} onClose={close} />}
      {form && form.kind !== "import" && <VariableForm key={form.kind === "replace" ? form.name : "new"} replaces={form.kind === "replace" ? form.name : undefined} existing={ownVariables} onSave={save} onClose={close} />}
      <Tray title="Variables" aside={rows.length > 0 && `${rows.length} in ${environment}`}>
        {rows.length === 0
          ? (
            <EmptyState action={!form && <span className="flex flex-wrap justify-center gap-2"><Button variant="outline" onClick={() => setForm({ kind: "add" })}><PlusIcon />Add variable</Button><Button variant="outline" onClick={() => setForm({ kind: "import" })}><UploadSimpleIcon />Import .env</Button></span>}>
              No variables in {environment}. Add the settings and passwords your app reads when it starts.
            </EmptyState>
          )
          : (
            <>
              <div className="flex flex-wrap gap-2 border-b p-2">
                <Button variant="quiet" onClick={() => setForm({ kind: "add" })} className="px-3"><PlusIcon />Add variable</Button>
                <Button variant="quiet" onClick={() => setForm({ kind: "import" })} className="px-3"><UploadSimpleIcon />Import .env</Button>
                <CopyButton text={envExample(rows.map(({ name }) => name))} label="Copy the names">Copy names</CopyButton>
              </div>
              <DataTable label="Variables" columns={columns} rows={rows} rowKey={({ key }) => key} />
            </>
          )}
      </Tray>
      <p className="text-small text-muted-foreground">HostForge also sets PORT. Nobody can read a saved value here, so keep your own copy.</p>
    </>
  )
}

const databaseSettings = (projectID: string, databaseID: string) => `/projects/${projectID}/services/${databaseID}/settings`

function saveError(error: Error) {
  return error.message === "env_too_many_keys" ? "This app has the most variables it can have." : errorText(error)
}
