import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { Link } from "react-router-dom"

import { api, type EnvironmentVariableDTO, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { DataTable } from "@/components/data-table"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { When } from "@/components/when"
import { isRunning } from "@/lib/deployments"
import { databaseTabPath, projectTabPath, type ServicePlace, textLink } from "@/lib/links"
import { savedValue } from "@/lib/variables"
import { type ConnectedDatabase, useConnectedDatabases } from "@/project-queries"
import { ServicePage, type ServicePageData } from "@/service-page"
import { DeployToUse } from "@/service-parts"
import { useVariableChanges } from "@/variable-changes"
import { AddVariables, type OpenForm, VariableButtons, VariableForms, VariableTools } from "@/variable-parts"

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

function Variables({ project, place, environment, row, state, latest }: ServicePageData) {
  const { projectID, environmentID, serviceID } = place
  const own = useQuery({ queryKey: queryKeys.variables(projectID, environmentID, serviceID), queryFn: ({ signal }) => api.environmentVariables(projectID, environmentID, serviceID, signal) })
  const shared = useQuery({ queryKey: queryKeys.variables(projectID, environmentID), queryFn: ({ signal }) => api.environmentVariables(projectID, environmentID, "", signal) })
  const databases = useConnectedDatabases(project, environmentID, serviceID)
  const [form, setForm] = useState<OpenForm>()
  // A deleted value leaves no time behind, so remember which deploy still has it.
  const [deletedAfter, setDeletedAfter] = useState<string>()
  const { save, remove } = useVariableChanges(place, () => setDeletedAfter(row.lastDeployment?.id))

  const queries = [own, shared, databases]
  if (queries.some((query) => query.isError)) return <Tray title="Variables"><LoadError what="the variables" onRetry={() => queries.forEach((query) => query.isError && void query.refetch())} /></Tray>
  if (!own.data || !shared.data || databases.isPending) return <Tray title="Variables"><LoadingRows label="Loading the variables" rows={4} /></Tray>

  const ownVariables = own.data.variables
  const saved = [...ownVariables, ...shared.data.variables]
  const rows = variableRows(ownVariables, shared.data.variables, databases.connected)
  const clashes = databases.connected.filter((item) => !item.replaces && saved.some(({ key }) => key === item.variable))
  const values = latest.find(isRunning) ?? state?.active_deployment
  const changed = values && (saved.some((item) => Date.parse(item.updated_at) > Date.parse(values.created_at)) || (deletedAfter !== undefined && deletedAfter === row.lastDeployment?.id))

  const columns = [
    { label: "Name", render: (item: VariableRow) => <span className="font-mono text-small wrap-anywhere">{item.name}</span> },
    { label: "Value", render: (item: VariableRow) => item.saved ? savedValue(item.saved) : "Private address", mono: true },
    { label: "From", render: ({ from, replacedBy }: VariableRow) => <>{from === "app" ? "This app" : from === "shared" ? "Shared" : from.name}{replacedBy && <span className="block text-small">Not used: {replacedBy} sets it</span>}</> },
    { label: "Changed", render: (item: VariableRow) => item.saved ? <When at={item.saved.updated_at} /> : "By HostForge", mono: true },
    { label: "Actions", render: ({ from, name, saved: variable }: VariableRow) => variable && from === "app"
      ? <VariableButtons name={name} busy={remove.isPending} warning="HostForge cannot get the value back. The running app keeps it until the next deploy." onReplace={() => setForm({ kind: "replace", name })} onDelete={() => remove.mutate(variable)} />
      : <Link to={from === "shared" ? projectTabPath(projectID, "Variables", environmentID) : databaseSettings(place, (from as ConnectedDatabase).id)} aria-label={`Change ${name}`} className={`${textLink} inline-flex items-center max-md:min-h-11`}>Change</Link> },
  ]

  return (
    <>
      {clashes.map((item) => (
        <Alert key={item.id} title={`${item.variable} is set twice`} action={<Button asChild variant="outline"><Link to={databaseSettings(place, item.id)}>Open {item.name}</Link></Button>}>
          The database {item.name} sets it, and so does a variable. The next deploy fails. Delete the variable, or let the database replace it.
        </Alert>
      ))}
      {changed && <DeployToUse row={row} what="variables" />}
      <VariableForms form={form} existing={ownVariables} onSave={save} onClose={() => setForm(undefined)} />
      <Tray title="Variables" aside={rows.length > 0 && `${rows.length} in ${environment}`}>
        {rows.length === 0
          ? (
            <EmptyState action={!form && <AddVariables onOpen={setForm} />}>
              No variables in {environment}. Add the settings and passwords your app reads when it starts.
            </EmptyState>
          )
          : (
            <>
              <VariableTools names={rows.map(({ name }) => name)} onOpen={setForm} />
              <DataTable label="Variables" columns={columns} rows={rows} rowKey={({ key }) => key} />
            </>
          )}
      </Tray>
      <p className="text-small text-muted-foreground">HostForge also sets PORT. Nobody can read a saved value here, so keep your own copy.</p>
    </>
  )
}

const databaseSettings = (place: ServicePlace, databaseID: string) => databaseTabPath({ ...place, serviceID: databaseID }, "settings")
