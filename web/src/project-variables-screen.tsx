import { useQuery } from "@tanstack/react-query"
import { useState } from "react"

import { api, type EnvironmentDTO, type EnvironmentVariableDTO, queryKeys } from "@/api"
import { DataTable } from "@/components/data-table"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { When } from "@/components/when"
import { savedValue } from "@/lib/variables"
import { ProjectPage } from "@/project-page"
import { useVariableChanges } from "@/variable-changes"
import { AddVariables, type OpenForm, VariableButtons, VariableForms, VariableTools } from "@/variable-parts"

/** docs/ui-revamp-plan.md, screen 8. */
export function ProjectVariablesScreen({ projectID, environmentID }: { projectID: string; environmentID?: string }) {
  return <ProjectPage projectID={projectID} environmentID={environmentID} tab="Variables">{(_, environment) => <SharedVariables key={environment.id} projectID={projectID} environment={environment} />}</ProjectPage>
}

function SharedVariables({ projectID, environment }: { projectID: string; environment: EnvironmentDTO }) {
  const query = useQuery({ queryKey: queryKeys.variables(projectID, environment.id), queryFn: ({ signal }) => api.environmentVariables(projectID, environment.id, "", signal) })
  const [form, setForm] = useState<OpenForm>()
  const { save, remove } = useVariableChanges({ projectID, environmentID: environment.id })

  if (!query.data) return <Tray title="Shared variables">{query.isError ? <LoadError what="the variables" onRetry={() => void query.refetch()} /> : <LoadingRows label="Loading the variables" />}</Tray>

  const variables = [...query.data.variables].sort((a, b) => a.key.localeCompare(b.key))
  const columns = [
    { label: "Name", render: ({ key }: EnvironmentVariableDTO) => <span className="font-mono text-small wrap-anywhere">{key}</span> },
    { label: "Value", render: savedValue, mono: true },
    { label: "Changed", render: ({ updated_at }: EnvironmentVariableDTO) => <When at={updated_at} />, mono: true },
    { label: "Actions", render: (item: EnvironmentVariableDTO) => <VariableButtons name={item.key} busy={remove.isPending} warning="HostForge cannot get the value back. Running apps keep it until their next deploy." onReplace={() => setForm({ kind: "replace", name: item.key })} onDelete={() => remove.mutate(item)} /> },
  ]

  return (
    <>
      <VariableForms form={form} existing={variables} onSave={save} onClose={() => setForm(undefined)} />
      <Tray title="Shared variables" aside={variables.length > 0 && `${variables.length} in ${environment.name}`}>
        {variables.length === 0
          ? <EmptyState action={!form && <AddVariables onOpen={setForm} />}>No shared variables in {environment.name}. Add a value here when more than one app needs it.</EmptyState>
          : (
            <>
              <VariableTools names={variables.map(({ key }) => key)} onOpen={setForm} />
              <DataTable label="Shared variables" columns={columns} rows={variables} rowKey={({ id }) => id} />
            </>
          )}
      </Tray>
      <p className="max-w-prose text-small text-muted-foreground">Every app in {environment.name} gets these with its next deploy. An app that sets the same name uses its own value.</p>
    </>
  )
}
