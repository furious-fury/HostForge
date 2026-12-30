import { useQuery } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { Link, Navigate, useSearchParams } from "react-router-dom"

import { api, APIError, type EnvironmentDTO, queryKeys } from "@/api"
import { EnvironmentSwitch } from "@/components/environment-switch"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { ProjectTabs } from "@/components/project-tabs"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { type ProjectTab, projectTabPath } from "@/lib/links"
import type { ProjectDetail } from "@/lib/services"

type ProjectPageProps = {
  projectID: string
  /** Without it, the page opens the one that `?environment=` names, or Production. */
  environmentID?: string
  tab: Exclude<ProjectTab, "Settings" | "Activity">
  actions?: (project: ProjectDetail, environment: EnvironmentDTO) => ReactNode
  children: (project: ProjectDetail, environment: EnvironmentDTO) => ReactNode
}

/** The header and tabs of the pages that show one environment of a project. */
export function ProjectPage({ projectID, environmentID, tab, actions, children }: ProjectPageProps) {
  const [search] = useSearchParams()
  return (
    <LoadedProject projectID={projectID} what={tab === "Overview" ? "Services" : tab}>
      {(project) => {
        const { application, environments } = project
        const environment = environments.find(({ id }) => id === environmentID)
        if (!environment) {
          const first = environments.find(({ name }) => name === search.get("environment")) ?? environments.find(({ kind }) => kind === "production") ?? environments[0]
          if (first) return <Navigate replace to={projectTabPath(projectID, tab, first.id)} />
          return (
            <Page>
              <PageHeader title={application.name} />
              <Tray title="Services"><EmptyState>This project has no environment, so nothing can run in it.</EmptyState></Tray>
            </Page>
          )
        }
        return (
          <Page>
            <PageHeader
              title={application.name}
              context={<><EnvironmentSwitch active={environment.name} environments={environments.map(({ id, name }) => ({ label: name, href: projectTabPath(projectID, tab, id) }))} />{application.archived && <Status tone="off">Archived</Status>}</>}
              actions={actions?.(project, environment)}
            />
            {tab === "Overview" && application.description && <p className="max-w-prose text-body text-muted-foreground">{application.description}</p>}
            <ProjectTabs active={tab} projectID={projectID} environmentID={environment.id} className="mb-0" />
            {children(project, environment)}
          </Page>
        )
      }}
    </LoadedProject>
  )
}

/** Says when a project is loading, gone, or not reachable. */
export function LoadedProject({ projectID, what, children }: { projectID: string; what: string; children: (project: ProjectDetail) => ReactNode }) {
  const query = useQuery({ queryKey: queryKeys.application(projectID), queryFn: ({ signal }) => api.application(projectID, signal), refetchInterval: 15_000 })
  if (query.data) return children(query.data)
  const gone = query.error instanceof APIError && query.error.status === 404
  return (
    <Page>
      <PageHeader title="Project" />
      <Tray title={what}>
        {gone
          ? <EmptyState action={<Button asChild variant="outline"><Link to="/projects">Open projects</Link></Button>}>This project does not exist any more.</EmptyState>
          : query.isError
            ? <LoadError what="this project" onRetry={() => void query.refetch()} />
            : <LoadingRows label="Loading the project" rows={5} />}
      </Tray>
    </Page>
  )
}
