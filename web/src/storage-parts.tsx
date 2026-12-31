import { useMutation, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useState } from "react"

import { api, queryKeys, type StorageFolderDTO } from "@/api"
import { AppSelect } from "@/components/app-select"
import { ConfirmationAction } from "@/components/confirmation-action"
import { Field } from "@/components/field"
import { TrashIcon } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { errorText, formatSize } from "@/lib/format"
import { useToast } from "@/toast-provider"

const knownErrors: Record<string, string> = {
  invalid_storage_path: "Use a full path, such as /data or /app/uploads. Not /app itself, and not a system folder such as /etc or /tmp.",
  duplicate_storage_path: "This app already keeps this folder.",
}

export type StorageApp = { id: string; name: string; project: string }

type AddFolderProps = {
  /** With one app there is nothing to choose. */
  apps: readonly StorageApp[]
  choose?: boolean
  onSaved: () => void
  onCancel?: () => void
}

/** The form that adds a folder to an app. */
export function AddFolder({ apps, choose = false, onSaved, onCancel }: AddFolderProps) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [path, setPath] = useState("")
  const [chosen, setChosen] = useState("")
  const app = apps.find(({ id }) => id === chosen) ?? (apps.length === 1 ? apps[0] : undefined)
  const add = useMutation({
    mutationFn: (id: string) => api.addServiceStorage(id, path.trim()),
    onSuccess: async ({ folder }) => {
      setPath("")
      toast(choose ? `${folder.path} added. Deploy ${app?.name} to use it.` : `${folder.path} added.`)
      await Promise.all([queryKeys.storage, queryKeys.service(app!.id)].map((queryKey) => queryClient.invalidateQueries({ queryKey })))
      onSaved()
    },
  })

  return (
    <form className="grid items-start gap-4 p-3.5 md:grid-cols-2" onSubmit={(event: FormEvent) => { event.preventDefault(); if (app) add.mutate(app.id) }}>
      {choose && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="text-body font-semibold">App</p>
          <AppSelect searchable aria-label="App" value={app?.id ?? ""} onValueChange={(id) => { setChosen(id); add.reset() }} options={apps.map(({ id, name, project }) => ({ value: id, label: `${name}, ${project}` }))} placeholder="Choose an app" searchPlaceholder="Find an app" emptyMessage="No app has this name." className="w-full" />
        </div>
      )}
      <Field label="Folder to keep" hint="Your code is in /app, so ./data in your code is /app/data here." error={add.error ? knownErrors[add.error.message] ?? errorText(add.error) : undefined}>
        {(control) => (
          <div className="flex gap-2">
            <Input {...control} value={path} onChange={(event) => { setPath(event.target.value); add.reset() }} placeholder="/data" className="font-mono" autoCapitalize="none" autoComplete="off" spellCheck={false} />
            {!choose && <Button type="submit" variant="outline" busy={add.isPending} disabled={!path.trim()}>Add folder</Button>}
          </div>
        )}
      </Field>
      <div className={`flex flex-col gap-2 text-body text-muted-foreground ${choose ? "md:col-span-2" : ""}`}>
        <p>Files in this folder stay after a deploy. Use it for uploads or a SQLite file. Each environment has its own files.</p>
        <p>With storage, a deploy stops the old version before the new one starts, so the app is offline for a moment. Turn on backups on the Backups tab of the app.</p>
      </div>
      {choose && (
        <div className="flex flex-wrap gap-2 md:col-span-2">
          <Button type="submit" busy={add.isPending} disabled={!path.trim() || !app}>Add folder</Button>
          <Button type="button" variant="quiet" disabled={add.isPending} onClick={onCancel}>Cancel</Button>
        </div>
      )}
    </form>
  )
}

export function RemoveFolder({ folder, onSaved }: { folder: StorageFolderDTO; onSaved?: () => void }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const remove = useMutation({
    mutationFn: () => api.deleteServiceStorage(folder.service_id, folder.id),
    onSuccess: async () => {
      toast(`${folder.path} removed.`)
      onSaved?.()
      await Promise.all([queryKeys.storage, queryKeys.service(folder.service_id)].map((queryKey) => queryClient.invalidateQueries({ queryKey })))
    },
    onError: (error) => toast(`Could not remove ${folder.path}. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })
  // The volume of a Compose file has a name instead of a path.
  const isVolume = !folder.path.startsWith("/")
  const places = folder.volumes.map((volume) => volume.environment_name).join(" and ")
  return (
    <ConfirmationAction
      destructive
      title={`Remove ${folder.path} from ${folder.service_name}?`}
      description={places ? isVolume ? `The next deploy deletes its files in ${places}. Nobody can get them back. If the Compose file still has this volume, it starts empty.` : `The next deploy starts without this folder and deletes its files in ${places}. Only a backup still has them.` : "The app has not used this folder yet, so no files are lost."}
      confirmLabel={isVolume ? "Remove volume" : "Remove folder"}
      confirmationText={places ? folder.path : undefined}
      onConfirm={() => remove.mutate()}
      trigger={<Button variant="ghost" size="icon" title="Remove" aria-label={`Remove ${folder.path} from ${folder.service_name}`} disabled={remove.isPending}><TrashIcon /></Button>}
    />
  )
}

/** "Production: 42 MB" for each environment that has the folder. */
export function folderSizes({ volumes }: StorageFolderDTO) {
  return volumes.map(({ environment_name, size_bytes }) => `${environment_name}: ${size_bytes === undefined ? "size not known" : formatSize(size_bytes)}`)
}
