import { useQuery } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { Link, useNavigate, useSearchParams } from "react-router-dom"

import { api, APIError, queryKeys } from "@/api"
import { AddApp } from "@/add-app"
import { AddDatabase } from "@/add-database"
import { CodeIcon, DatabaseIcon, type Icon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { deploymentPath, projectPath } from "@/lib/links"

const titles = { app: "Add an app", database: "Add a database" }

/** docs/ui-revamp-plan.md, screen 10. The choice is in the address, so Back returns to it. */
export function AddServiceScreen({ projectID }: { projectID: string }) {
  const navigate = useNavigate()
  const [search] = useSearchParams()
  const type = search.get("type")
  const query = useQuery({ queryKey: queryKeys.application(projectID), queryFn: ({ signal }) => api.application(projectID, signal) })
  const project = query.data
  const environment = project?.environments.find(({ id }) => id === search.get("environment")) ?? project?.environments.find(({ kind }) => kind === "production") ?? project?.environments[0]
  const choose = (next?: string) => {
    const params = new URLSearchParams(search)
    if (next) params.set("type", next)
    else params.delete("type")
    return `/projects/${projectID}/services/new?${params}`
  }

  if (!project || !environment) {
    const gone = query.error instanceof APIError && query.error.status === 404
    return (
      <Page narrow>
        <PageHeader title="Add a service" />
        <Tray title="Service">
          {project ? <EmptyState>This project has no environment, so nothing can run in it.</EmptyState>
            : gone ? <EmptyState action={<Button asChild variant="outline"><Link to="/projects">Open projects</Link></Button>}>This project does not exist any more.</EmptyState>
              : query.isError ? <LoadError what="this project" onRetry={() => void query.refetch()} />
                : <LoadingRows label="Loading the project" />}
        </Tray>
      </Page>
    )
  }

  if (type === "app") return <Page narrow><PageHeader title={titles.app} /><AddApp project={project} startIn={environment.id} cancelTo={project.services.length ? projectPath({ projectID, environmentID: environment.id }) : choose()} onDeployed={(deployment) => navigate(deploymentPath(deployment), { replace: true })} /></Page>
  if (type === "database") return <Page narrow><PageHeader title={titles.database} /><AddDatabase from={{ projectID, environment }} cancelTo={project.services.length ? projectPath({ projectID, environmentID: environment.id }) : choose()} /></Page>
  return (
    <Page narrow>
      <PageHeader title="Add a service" />
      <div className="grid gap-4 sm:grid-cols-2">
        <Choice to={choose("app")} icon={CodeIcon} title="App">A website, an API or a worker from GitHub. HostForge builds it and gives it an address.</Choice>
        <Choice to={choose("database")} icon={DatabaseIcon} title="Database">PostgreSQL, MySQL, MariaDB, MongoDB, Redis or Valkey. Only your apps can reach it.</Choice>
      </div>
    </Page>
  )
}

function Choice({ to, icon: ChoiceIcon, title, children }: { to: string; icon: Icon; title: string; children: ReactNode }) {
  return (
    <Link to={to} className="group focus-ring flex rounded-tray border bg-tray p-1">
      <span className="flex flex-1 flex-col gap-2 rounded-card border bg-card p-4 shadow-raised transition-colors group-hover:bg-muted">
        <ChoiceIcon size={24} aria-hidden="true" />
        <span className="text-heading font-semibold">{title}</span>
        <span className="text-body text-muted-foreground">{children}</span>
      </span>
    </Link>
  )
}
