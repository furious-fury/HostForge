import { useMutation, useQuery } from "@tanstack/react-query"
import { type FormEvent, type RefObject, useRef, useState } from "react"
import { Link } from "react-router-dom"

import { api, type ApplicationDTO, queryKeys } from "@/api"
import { ActionMenu } from "@/components/action-menu"
import { ConfirmationAction } from "@/components/confirmation-action"
import { Field } from "@/components/field"
import { ArchiveIcon, FileCodeIcon, PencilSimpleIcon, PlusIcon, TrashIcon } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { errorText } from "@/lib/format"
import { newServicePath, textLink } from "@/lib/links"
import type { ProjectDetail } from "@/lib/services"
import { deletionText, useArchiveProject, useDeleteProject, useRefreshProjects } from "@/project-mutations"
import { useToast } from "@/toast-provider"

/** What you can do with a project from the list. */
export function ProjectMenu({ project, className }: { project: ApplicationDTO; className?: string }) {
  const [dialog, setDialog] = useState<"rename" | "delete">()
  const button = useRef<HTMLButtonElement>(null)
  const archive = useArchiveProject(project)
  const environmentID = project.environment_health?.find(({ kind }) => kind === "production")?.environment_id ?? ""
  const change = (open: boolean) => { if (!open) setDialog(undefined) }

  return (
    <>
      <ActionMenu
        buttonRef={button}
        label={`Actions for ${project.name}`}
        className={className}
        actions={[
          { label: "Rename", icon: PencilSimpleIcon, onSelect: () => setDialog("rename") },
          ...(project.archived ? [] : [
            { label: "Add a service", icon: PlusIcon, href: newServicePath(project.id, environmentID) },
            { label: "Shared variables", icon: FileCodeIcon, href: `/projects/${project.id}/${environmentID}/variables` },
          ]),
          { label: project.archived ? "Restore" : "Archive", icon: ArchiveIcon, onSelect: () => archive.mutate() },
          { label: "Delete", icon: TrashIcon, destructive: true, onSelect: () => setDialog("delete") },
        ]}
      />
      <RenameDialog project={project} open={dialog === "rename"} onOpenChange={change} returnFocus={button} />
      <DeleteDialog project={project} open={dialog === "delete"} onOpenChange={change} returnFocus={button} />
    </>
  )
}

type DialogProps = { project: ApplicationDTO; open: boolean; onOpenChange: (open: boolean) => void; returnFocus: RefObject<HTMLButtonElement | null> }

function RenameDialog({ project, open, onOpenChange, returnFocus }: DialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={() => returnFocus.current?.focus()}>
        <DialogHeader>
          <DialogTitle>Rename {project.name}</DialogTitle>
          <DialogDescription>Only the name changes. Your apps and addresses stay as they are.</DialogDescription>
        </DialogHeader>
        <RenameForm project={project} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function RenameForm({ project, onClose }: { project: ApplicationDTO; onClose: () => void }) {
  const toast = useToast()
  const refresh = useRefreshProjects()
  const [name, setName] = useState(project.name)
  const save = useMutation({
    mutationFn: () => api.updateApplication(project.id, { name: name.trim() }),
    onSuccess: async () => { toast(`${project.name} is now ${name.trim()}.`); await refresh(); onClose() },
  })
  return (
    <form className="grid gap-4" onSubmit={(event: FormEvent) => { event.preventDefault(); save.mutate() }}>
      <Field label="Name" error={!name.trim() ? "The project needs a name." : save.error ? errorText(save.error) : undefined}>
        {(control) => <Input {...control} autoComplete="off" value={name} onFocus={(event) => event.target.select()} onChange={(event) => { save.reset(); setName(event.target.value) }} />}
      </Field>
      <DialogFooter className="gap-2 sm:space-x-0">
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" busy={save.isPending} disabled={!name.trim() || name.trim() === project.name}>Rename</Button>
      </DialogFooter>
    </form>
  )
}

function DeleteDialog({ project, open, onOpenChange, returnFocus }: DialogProps) {
  // The list has no detail for an archived project.
  const detail = useQuery({ queryKey: queryKeys.application(project.id), queryFn: ({ signal }) => api.application(project.id, signal), enabled: open })
  const remove = useDeleteProject(project)
  const databases = detail.data?.services.filter(({ service_type }) => service_type === "database") ?? []

  // The server refuses this, so say it before anyone tries.
  if (databases.length) return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent role="alertdialog" onCloseAutoFocus={() => returnFocus.current?.focus()}>
        <DialogHeader>
          <DialogTitle>Delete the databases of {project.name} first</DialogTitle>
          <DialogDescription>This protects their data. After that, you can delete the project.</DialogDescription>
        </DialogHeader>
        <DatabaseLinks project={project.id} databases={databases} />
      </DialogContent>
    </Dialog>
  )
  return (
    <ConfirmationAction
      destructive
      open={open}
      onOpenChange={onOpenChange}
      returnFocus={returnFocus}
      title={`Delete ${project.name}?`}
      description={detail.data ? deletionText(detail.data) : detail.isError ? "HostForge could not look at what is in this project. Close this and try again." : "Looking at what is in this project."}
      confirmLabel="Delete project"
      confirmationText={detail.data && project.name}
      valid={Boolean(detail.data)}
      onConfirm={() => remove.mutate()}
    />
  )
}

function DatabaseLinks({ project, databases }: { project: string; databases: ProjectDetail["services"] }) {
  return (
    <ul className="divide-y rounded-control border text-body">
      {databases.map(({ id, name }) => (
        <li key={id} className="flex min-h-11 items-center justify-between gap-4 px-3.5">
          <span className="min-w-0 truncate">{name}</span>
          <Link to={`/projects/${project}/services/${id}/settings`} className={`${textLink} inline-flex min-h-11 items-center`} aria-label={`Open ${name}`}>Open</Link>
        </li>
      ))}
    </ul>
  )
}
