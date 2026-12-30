import { useMutation, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useState } from "react"
import { Link, useNavigate } from "react-router-dom"

import { api, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { Field } from "@/components/field"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { errorText } from "@/lib/format"

/** docs/ui-revamp-plan.md, screen 5. */
export function NewProjectScreen() {
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const create = useMutation({
    mutationFn: () => api.createApplication({ name: name.trim(), description: description.trim() }),
    onSuccess: ({ application }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.applications })
      // Back must not open this form again, because it would make a second project.
      navigate(`/projects/${application.id}/services/new`, { replace: true })
    },
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (name.trim() && !create.isPending) create.mutate()
  }

  return (
    <Page>
      <PageHeader title="New project" />
      {create.isError && <Alert title="The project was not created">{errorText(create.error)}</Alert>}
      <Tray title="Details" className="w-full max-w-3xl">
        <form onSubmit={submit} className="flex flex-col">
          <div className="flex flex-col gap-4 p-3.5">
            <Field label="Name" hint="The name of your product, such as Shop.">
              {(control) => <Input {...control} autoFocus required autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} />}
            </Field>
            <Field label="Description (optional)">
              {(control) => <Input {...control} autoComplete="off" value={description} onChange={(event) => setDescription(event.target.value)} />}
            </Field>
            <p className="text-body text-muted-foreground">HostForge makes two environments for you: Production and Staging. Next, you add an app or a database.</p>
          </div>
          <div className="flex flex-wrap gap-2 border-t p-3.5">
            <Button type="submit" disabled={!name.trim()} busy={create.isPending}>Create project</Button>
            <Button asChild variant="quiet"><Link to="/projects">Cancel</Link></Button>
          </div>
        </form>
      </Tray>
    </Page>
  )
}
