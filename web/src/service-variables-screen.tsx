import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useRef, useState } from "react"
import { Link } from "react-router-dom"

import { api, type EnvironmentVariableDTO, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { ConfirmationAction } from "@/components/confirmation-action"
import { CopyButton } from "@/components/copy-button"
import { DataTable } from "@/components/data-table"
import { Field } from "@/components/field"
import { PencilSimpleIcon, PlusIcon, TrashIcon, UploadSimpleIcon } from "@/components/icons"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { When } from "@/components/when"
import { envExample, type EnvFileEntry, envKey, envKeyError, MAX_ENV_FILE_BYTES, parseEnvFile } from "@/env-file"
import { isRunning } from "@/lib/deployments"
import { errorText } from "@/lib/format"
import { type ServicePlace, textLink } from "@/lib/links"
import { type ConnectedDatabase, useConnectedDatabases } from "@/project-queries"
import { ServicePage, type ServicePageData } from "@/service-page"
import { DeployToUse } from "@/service-parts"
import { useToast } from "@/toast-provider"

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
    { label: "Value", render: (item: VariableRow) => savedValue(item), mono: true },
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

function savedValue({ saved }: VariableRow) {
  if (!saved) return "Private address"
  // The server sends the last four characters. For a shorter value, that is all of it.
  if (saved.value_last4.length === 4) return `Ends in ${saved.value_last4}`
  return saved.value_last4 ? "Short value" : "Empty"
}

function saveError(error: Error) {
  return error.message === "env_too_many_keys" ? "This app has the most variables it can have." : errorText(error)
}

type FormProps = {
  existing: EnvironmentVariableDTO[]
  /** Throws when something was not saved. */
  onSave: (entries: EnvFileEntry[]) => Promise<void>
  onClose: () => void
}

function VariableForm({ existing, onSave, onClose, replaces }: FormProps & { replaces?: string }) {
  const [name, setName] = useState(replaces ?? "")
  const [value, setValue] = useState("")
  const save = useMutation({ mutationFn: onSave })
  const key = envKey(name)
  const wrong = key ? envKeyError(key) : undefined
  const known = existing.some((item) => item.key === key)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    save.mutate([{ key, value }])
  }

  return (
    <Tray title={replaces ? `Replace ${replaces}` : "Add a variable"}>
      <form onSubmit={submit} className="flex flex-col gap-4 p-3.5">
        <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <Field label="Name" error={wrong && sentence(wrong)} hint={known && !replaces ? "This replaces the value you have now." : undefined}>
            {(control) => <Input {...control} autoFocus={!replaces} readOnly={Boolean(replaces)} value={name} onChange={(event) => setName(event.target.value)} placeholder="API_KEY" autoComplete="off" autoCapitalize="characters" spellCheck={false} className="font-mono" />}
          </Field>
          {/* As high as the name. It grows for a value of more lines, such as a key file. */}
          <Field label="Value" hint="You cannot read it here after you save it.">
            {(control) => <Textarea {...control} autoFocus={Boolean(replaces)} rows={1} value={value} onChange={(event) => setValue(event.target.value)} autoComplete="off" spellCheck={false} className="field-sizing-content max-h-60 min-h-(--control) resize-none py-2.5 font-mono max-md:py-2.25" />}
          </Field>
        </div>
        <SaveRow error={save.error} busy={save.isPending} disabled={!key || Boolean(wrong) || !value} label={known ? "Replace value" : "Save variable"} onClose={onClose} />
      </form>
    </Tray>
  )
}

function ImportForm({ existing, onSave, onClose }: FormProps) {
  const [text, setText] = useState("")
  const [fileError, setFileError] = useState("")
  const file = useRef<HTMLInputElement>(null)
  const save = useMutation({ mutationFn: onSave })
  const { entries, errors } = parseEnvFile(text)
  const replaced = entries.filter(({ key }) => existing.some((item) => item.key === key)).map(({ key }) => key)
  const read = async (chosen?: File) => {
    if (!chosen) return
    const tooLarge = chosen.size > MAX_ENV_FILE_BYTES
    setFileError(tooLarge ? "This file is larger than 1 MB." : "")
    if (!tooLarge) setText(await chosen.text())
  }

  return (
    <Tray title="Import .env" aside={<button type="button" onClick={() => file.current?.click()} className={textLink}>Choose a file</button>}>
      <form onSubmit={(event) => { event.preventDefault(); save.mutate(entries) }} className="flex flex-col gap-4 p-3.5">
        <input ref={file} type="file" aria-label=".env file" hidden onChange={(event) => { void read(event.target.files?.[0]); event.currentTarget.value = "" }} />
        <Field label="Lines" error={fileError || undefined} hint="One NAME=value on each line.">
          {(control) => <Textarea {...control} autoFocus rows={8} value={text} onChange={(event) => setText(event.target.value)} placeholder={"API_KEY=...\nMAIL_FROM=shop@example.com"} autoComplete="off" spellCheck={false} className="font-mono whitespace-pre" />}
        </Field>
        <div role="status" className="text-body empty:hidden">
          {errors.length > 0 && (
            <ul className="text-bad">
              {errors.slice(0, 5).map(({ line, message }) => <li key={`${line}${message}`}>{line ? `Line ${line}: ${message}.` : sentence(message)}</li>)}
              {errors.length > 5 && <li>And {errors.length - 5} more.</li>}
            </ul>
          )}
          {entries.length > 0 && <p>{entries.length === 1 ? "1 variable is" : `${entries.length} variables are`} ready.{replaced.length > 0 && ` This replaces ${replaced.join(", ")}.`}</p>}
        </div>
        <SaveRow error={save.error} busy={save.isPending} disabled={!entries.length} label={entries.length > 1 ? `Save ${entries.length} variables` : "Save variable"} onClose={onClose} />
      </form>
    </Tray>
  )
}

function sentence(message: string) {
  return `${message[0].toUpperCase()}${message.slice(1)}.`
}

function SaveRow({ error, busy, disabled, label, onClose }: { error: Error | null; busy: boolean; disabled: boolean; label: string; onClose: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="submit" busy={busy} disabled={disabled}>{label}</Button>
      <Button type="button" variant="quiet" onClick={onClose}>Cancel</Button>
      {error && <p role="alert" className="w-full text-body text-bad">Not everything is saved. {error.message}</p>}
    </div>
  )
}
