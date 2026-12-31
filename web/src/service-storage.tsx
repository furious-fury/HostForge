import { useQuery } from "@tanstack/react-query"

import { api, queryKeys, type ServiceDTO } from "@/api"
import { LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { AddFolder, folderSizes, RemoveFolder } from "@/storage-parts"

type ServiceStorageProps = {
  service: ServiceDTO
  environment: string
  environmentID: string
  /** The app uses the change after its next deploy. */
  onSaved: () => void
}

/** The folders of an app that keep their files after a deploy. */
export function ServiceStorage({ service, environment, environmentID, onSaved }: ServiceStorageProps) {
  const storage = useQuery({ queryKey: queryKeys.serviceStorage(service.id), queryFn: ({ signal }) => api.serviceStorage(service.id, signal) })
  const folders = storage.data?.folders ?? []

  return (
    <Tray title="Storage" aside="in every environment">
      {storage.isError ? <LoadError what="the storage" onRetry={() => void storage.refetch()} />
        : storage.isPending ? <LoadingRows label="Loading the storage" rows={1} />
          : folders.length > 0 && (
            <ul aria-label="Storage folders" className="divide-y border-b">
              {folders.map((folder) => (
                <li key={folder.id} className="flex items-center justify-between gap-4 py-1.5 pr-2 pl-3.5">
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-0.5 py-1.5">
                    <span className="font-mono text-body font-semibold wrap-anywhere">{folder.path}</span>
                    <span className="text-small text-muted-foreground">
                      {[...folderSizes(folder), ...(folder.volumes.some((volume) => volume.environment_id === environmentID) ? [] : [`${environment}: from the next deploy`])].join(", ")}
                    </span>
                  </div>
                  <RemoveFolder folder={folder} onSaved={onSaved} />
                </li>
              ))}
            </ul>
          )}
      {service.runtime === "compose"
        ? <p className="p-3.5 text-body text-muted-foreground">{folders.length ? "These are the volumes of the Compose file. HostForge cannot back up their files yet." : "A volume in the Compose file keeps its files after a deploy. It shows here after the first deploy."}</p>
        : <AddFolder apps={[{ id: service.id, name: service.name, project: "" }]} onSaved={onSaved} />}
    </Tray>
  )
}
