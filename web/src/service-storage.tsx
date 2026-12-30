import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useState } from "react"

import { api, queryKeys, type ServiceDTO, type StorageFolderDTO } from "@/api"
import { ConfirmationAction } from "@/components/confirmation-action"
import { Field } from "@/components/field"
import { TrashIcon } from "@/components/icons"
import { LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { errorText, formatSize } from "@/lib/format"
import type { ProjectDetail } from "@/lib/services"
import { useToast } from "@/toast-provider"

const knownErrors: Record<string, string> = {
  invalid_storage_path: "Use a full path, such as /data or /app/uploads. Not /app itself, and not a system folder such as /etc or /tmp.",
  duplicate_storage_path: "This app already keeps this folder.",
}

type ServiceStorageProps = {
  service: ServiceDTO
  environments: ProjectDetail["environments"]
  environmentID: string
  /** The app uses the change after its next deploy. */
  onSaved: () => void
}

/** The folders of an app that keep their files after a deploy. */
export function ServiceStorage({ service, environments, environmentID, onSaved }: ServiceStorageProps) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [path, setPath] = useState("")
  const storage = useQuery({ queryKey: queryKeys.serviceStorage(service.id), queryFn: ({ signal }) => api.serviceStorage(service.id, signal) })
  const saved = async (message: string) => {
    toast(message)
    onSaved()
    await queryClient.invalidateQueries({ queryKey: queryKeys.serviceStorage(service.id) })
  }
  const add = useMutation({
    mutationFn: () => api.addServiceStorage(service.id, path.trim()),
    onSuccess: async ({ folder }) => { setPath(""); await saved(`${folder.path} added.`) },
  })
  const remove = useMutation({
    mutationFn: (folder: StorageFolderDTO) => api.deleteServiceStorage(service.id, folder.id),
    onSuccess: (_, folder) => saved(`${folder.path} removed.`),
    onError: (error, folder) => toast(`Could not remove ${folder.path}. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })
  const environmentName = (id: string) => environments.find((environment) => environment.id === id)?.name
  const folders = storage.data?.folders ?? []

  return (
    <Tray title="Storage" aside="in every environment">
      {storage.isError ? <LoadError what="the storage" onRetry={() => void storage.refetch()} />
        : storage.isPending ? <LoadingRows label="Loading the storage" rows={1} />
          : folders.length > 0 && (
            <ul aria-label="Storage folders" className="divide-y border-b">
              {folders.map((folder) => {
                const places = folder.volumes.map((volume) => environmentName(volume.environment_id)).filter(Boolean).join(" and ")
                return (
                  <li key={folder.id} className="flex items-center justify-between gap-4 py-1.5 pr-2 pl-3.5">
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-0.5 py-1.5">
                      <span className="font-mono text-body font-semibold wrap-anywhere">{folder.path}</span>
                      <span className="text-small text-muted-foreground">{folderText(folder, environmentID, environmentName)}</span>
                    </div>
                    <ConfirmationAction
                      destructive
                      title={`Remove ${folder.path}?`}
                      description={places ? `The next deploy starts without this folder and deletes its files in ${places}. Nobody can get them back.` : "No app has used this folder yet, so no files are lost."}
                      confirmLabel="Remove folder"
                      confirmationText={places ? folder.path : undefined}
                      onConfirm={() => remove.mutate(folder)}
                      trigger={<Button variant="ghost" size="icon" title="Remove" aria-label={`Remove ${folder.path}`} disabled={remove.isPending}><TrashIcon /></Button>}
                    />
                  </li>
                )
              })}
            </ul>
          )}
      <form className="grid items-start gap-4 p-3.5 md:grid-cols-2" onSubmit={(event: FormEvent) => { event.preventDefault(); add.mutate() }}>
        <Field label="Folder to keep" hint="Your code is in /app, so ./data in your code is /app/data here." error={add.error ? knownErrors[add.error.message] ?? errorText(add.error) : undefined}>
          {(control) => (
            <div className="flex gap-2">
              <Input {...control} value={path} onChange={(event) => { setPath(event.target.value); add.reset() }} placeholder="/data" className="font-mono" autoCapitalize="none" autoComplete="off" spellCheck={false} />
              <Button type="submit" variant="outline" busy={add.isPending} disabled={!path.trim()}>Add folder</Button>
            </div>
          )}
        </Field>
        <div className="flex flex-col gap-2 text-body text-muted-foreground">
          <p>Files in this folder stay after a deploy. Use it for uploads or a SQLite file. Each environment has its own files.</p>
          <p>With storage, a deploy stops the old version before the new one starts, so the app is offline for a moment. HostForge does not back up these files.</p>
        </div>
      </form>
    </Tray>
  )
}

/** Where the folder has files, and how much. */
function folderText({ volumes }: StorageFolderDTO, environmentID: string, environmentName: (id: string) => string | undefined) {
  const sizes = volumes.map(({ environment_id, size_bytes }) => `${environmentName(environment_id)}: ${size_bytes === undefined ? "size not known" : formatSize(size_bytes)}`)
  if (!volumes.some(({ environment_id }) => environment_id === environmentID)) sizes.push(`${environmentName(environmentID)}: from the next deploy`)
  return sizes.join(", ")
}
