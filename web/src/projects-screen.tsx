import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { Link, useSearchParams } from "react-router-dom"

import { api, type ApplicationDTO, queryKeys } from "@/api"
import { DataTable } from "@/components/data-table"
import { PlusIcon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { When } from "@/components/when"
import { DeploymentStatus } from "@/deployment-parts"
import { deploymentPath, projectPath, textLink } from "@/lib/links"
import { environmentHealth, type ServiceRow } from "@/lib/services"
import { useRefreshAfterDeploys, useServiceRows } from "@/project-queries"

/** docs/ui-revamp-plan.md, screen 4. */
export function ProjectsScreen() {
  const list = useQuery({ queryKey: queryKeys.applications, queryFn: ({ signal }) => api.applications(signal), refetchInterval: 30_000 })
  const { rows, isPending } = useServiceRows()
  useRefreshAfterDeploys()
  const [params, setParams] = useSearchParams()
  const [text, setText] = useState("")
  const showArchived = params.has("archived")

  const all = list.data?.applications ?? []
  const archivedCount = all.filter(({ archived }) => archived).length
  const inView = all.filter(({ archived }) => archived === showArchived)
  const shown = inView.filter(({ name, description }) => `${name} ${description}`.toLowerCase().includes(text.trim().toLowerCase()))

  return (
    <Page>
      {/* The top bar has this button from tablet size up, and an empty list has its own. */}
      <PageHeader title="Projects" actions={all.length > 0 && <Button asChild className="md:hidden"><Link to="/projects/new"><PlusIcon />New project</Link></Button>} />
      <Tray title={showArchived ? "Archived projects" : "All projects"} aside={inView.length > 0 && (shown.length === inView.length ? inView.length : `${shown.length} of ${inView.length}`)}>
        {all.length > 0 && (
          <div className="flex gap-2 border-b p-2">
            <Input type="search" aria-label="Search projects" placeholder="Search" value={text} onChange={(event) => setText(event.target.value)} className="min-w-0 md:max-w-96" />
            {(archivedCount > 0 || showArchived) && <Button variant="quiet" aria-pressed={showArchived} onClick={() => setParams(showArchived ? {} : { archived: "1" }, { replace: true })} className="aria-pressed:border-foreground">Archived ({archivedCount})</Button>}
          </div>
        )}
        {list.isPending || (isPending && !list.isError && all.length > 0)
          ? <LoadingRows label="Loading projects" />
          : !list.data
            ? <LoadError what="your projects" onRetry={() => void list.refetch()} />
            : shown.length
              ? <DataTable label="Projects" columns={projectColumns} rows={shown.map((project) => ({ project, rows: rows.filter(({ projectID }) => projectID === project.id) }))} rowKey={({ project }) => project.id} />
              : inView.length
                ? <EmptyState action={<Button variant="outline" onClick={() => setText("")}>Clear search</Button>}>No project matches “{text.trim()}”.</EmptyState>
                : showArchived
                  ? <EmptyState action={<Button variant="outline" onClick={() => setParams({}, { replace: true })}>Show all projects</Button>}>No archived projects.</EmptyState>
                  : <EmptyState action={<Button asChild><Link to="/projects/new"><PlusIcon />New project</Link></Button>}>{archivedCount ? "Every project is archived." : "No projects yet."} A project holds the apps and databases of one product.</EmptyState>}
      </Tray>
    </Page>
  )
}

type ProjectRow = { project: ApplicationDTO; rows: ServiceRow[] }

const projectColumns = [
  { label: "Project", render: ({ project }: ProjectRow) => (
    <>
      <Link to={`/projects/${project.id}`} className={textLink}>{project.name}</Link>
      {project.description && <span className="block max-w-80 truncate text-small font-normal text-muted-foreground max-md:pb-1" title={project.description}>{project.description}</span>}
    </>
  ) },
  { label: "Health", render: (row: ProjectRow) => <Health {...row} /> },
  { label: "Last deploy", render: ({ project }: ProjectRow) => <LastDeploy project={project} /> },
  { label: "Services", render: ({ project }: ProjectRow) => project.service_count ?? 0, mono: true },
  { label: "Domains", render: ({ project }: ProjectRow) => project.domain_count ?? 0, mono: true },
]

function LastDeploy({ project }: { project: ApplicationDTO }) {
  const last = project.latest_deployment
  if (!last) return "None yet"
  return (
    <Link to={deploymentPath({ ...last, application_id: project.id })} className={`${textLink} inline-flex items-center gap-2 whitespace-nowrap`}>
      <DeploymentStatus deployment={last} />
      <span className="font-mono text-small font-normal text-muted-foreground"><When at={last.created_at} /></span>
    </Link>
  )
}

/** One pill for each environment that has something in it. */
function Health({ project, rows }: ProjectRow) {
  const environments = (project.environment_health ?? []).flatMap((environment) => {
    const health = environmentHealth(environment, rows.filter(({ environmentID }) => environmentID === environment.environment_id))
    return health ? { ...environment, health } : []
  })
  if (!environments.length) return "Nothing deployed"
  return (
    <span className="inline-flex flex-wrap gap-x-4 gap-y-1.5 max-md:justify-end">
      {environments.map(({ environment_id, name, health }) => (
        <Link key={environment_id} to={projectPath({ projectID: project.id, environmentID: environment_id })} className="focus-ring inline-flex items-center gap-2 rounded-control text-small whitespace-nowrap hover:text-foreground hover:underline">
          {name} <Status tone={health.tone}>{health.label}</Status>
        </Link>
      ))}
    </span>
  )
}
