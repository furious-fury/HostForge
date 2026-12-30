import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { Link } from "react-router-dom"

import { api, queryKeys, type StorageFolderDTO } from "@/api"
import { DataTable } from "@/components/data-table"
import { PlusIcon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { formatSize } from "@/lib/format"
import { projectPath, serviceTabPath, textLink } from "@/lib/links"
import { useProjects } from "@/project-queries"
import { AddFolder, folderSizes, RemoveFolder } from "@/storage-parts"

/** docs/ui-revamp-plan.md, screen 29. */
export function StorageScreen() {
  const query = useQuery({ queryKey: queryKeys.storage, queryFn: ({ signal }) => api.storage(signal), refetchInterval: 15_000 })
  const { projects, ...projectsQuery } = useProjects()
  const [text, setText] = useState("")
  const [adding, setAdding] = useState(false)

  const apps = projects.flatMap(({ application, services }) => services.filter((service) => service.service_type === "application" && service.runtime !== "compose").map(({ id, name }) => ({ id, name, project: application.name })))
  const all = query.data?.folders ?? []
  const words = text.trim().toLowerCase()
  const shown = all.filter((folder) => `${folder.path} ${folder.service_name} ${folder.application_name}`.toLowerCase().includes(words))
  const used = all.flatMap(({ volumes }) => volumes).reduce((sum, { size_bytes = 0 }) => sum + size_bytes, 0)
  const addFolder = <Button onClick={() => setAdding(true)}><PlusIcon />Add folder</Button>

  return (
    <Page>
      <PageHeader title="Storage" actions={all.length > 0 && !adding && addFolder} />
      {adding && (
        <Tray title="Add a folder">
          {projectsQuery.isError ? <LoadError what="your apps" onRetry={projectsQuery.refetch} />
            : projectsQuery.isPending ? <LoadingRows label="Loading your apps" rows={2} />
              : apps.length ? <AddFolder choose apps={apps} onSaved={() => setAdding(false)} onCancel={() => setAdding(false)} />
                : <EmptyState action={<Button asChild variant="outline"><Link to="/projects">Open projects</Link></Button>}>A folder belongs to an app, and there is no app yet.</EmptyState>}
        </Tray>
      )}
      <Tray title="App folders" aside={all.length > 0 && (shown.length !== all.length ? `${shown.length} of ${all.length}` : used > 0 ? `${formatSize(used)} in ${all.length} ${all.length === 1 ? "folder" : "folders"}` : all.length)}>
        {all.length > 0 && (
          <div className="border-b p-2">
            <Input type="search" aria-label="Search folders" placeholder="Search" value={text} onChange={(event) => setText(event.target.value)} className="min-w-0 md:max-w-96" />
          </div>
        )}
        {query.isPending
          ? <LoadingRows label="Loading the folders" />
          : !query.data
            ? <LoadError what="your folders" onRetry={() => void query.refetch()} />
            : shown.length
              ? <DataTable label="Folders" columns={columns} rows={shown} rowKey={({ id }) => id} />
              : all.length
                ? <EmptyState action={<Button variant="outline" onClick={() => setText("")}>Show all folders</Button>}>No folder matches.</EmptyState>
                : <EmptyState action={!adding && addFolder}>No folders yet. A folder keeps the uploads or the SQLite file of an app after a deploy. Databases keep their data without one.</EmptyState>}
      </Tray>
    </Page>
  )
}

const placeOf = ({ application_id, environment_id, service_id }: StorageFolderDTO) => ({ projectID: application_id, environmentID: environment_id, serviceID: service_id })

const columns = [
  { label: "Folder", render: ({ path }: StorageFolderDTO) => <span className="font-mono wrap-anywhere">{path}</span> },
  { label: "App", render: (folder: StorageFolderDTO) => <Link to={serviceTabPath(placeOf(folder), "settings")} className={textLink}>{folder.service_name}</Link> },
  { label: "Project", render: (folder: StorageFolderDTO) => <Link to={projectPath(placeOf(folder))} className="focus-ring inline-block max-w-48 truncate rounded-control align-bottom hover:text-foreground hover:underline" title={folder.application_name}>{folder.application_name}</Link> },
  { label: "Files", render: (folder: StorageFolderDTO) => folder.volumes.length ? folderSizes(folder).map((size) => <span key={size} className="block">{size}</span>) : "From the next deploy" },
  { label: "Remove", render: (folder: StorageFolderDTO) => <RemoveFolder folder={folder} /> },
]
