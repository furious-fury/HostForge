import { useQuery } from "@tanstack/react-query"
import { lazy, Suspense, useEffect } from "react"
import { Link, Navigate, useLocation } from "react-router-dom"
import { api, queryKeys } from "@/api"
import { Button } from "@/components/ui/button"
import { AppShell } from "@/app-shell"
import { Page } from "@/components/page"
import { EmptyState } from "@/components/states"
import { Tray } from "@/components/tray"
import { oldProjectPages, type ServicePlace } from "@/lib/links"

const loadOverview = () => import("@/overview-screen")
const loadApplicationActivity = () => import("@/application-activity")
const loadNewProject = () => import("@/new-project-screen")
const loadProject = () => import("@/project-screen")
const loadProjects = () => import("@/projects-screen")
const loadAddService = () => import("@/add-service-screen")
const loadDeployment = () => import("@/deployment-screen")
const loadDeployments = () => import("@/deployments-screen")
const loadService = () => import("@/service-screen")
const loadServiceLogs = () => import("@/service-logs-screen")
const loadServiceMetrics = () => import("@/service-metrics-screen")
const loadServiceVariables = () => import("@/service-variables-screen")
const loadServiceDomains = () => import("@/service-domains-screen")
const loadServiceSettings = () => import("@/service-settings-screen")
const loadProjectDomains = () => import("@/project-domains-screen")
const loadProjectVariables = () => import("@/project-variables-screen")
const loadProjectSettings = () => import("@/project-settings-screen")
const loadObservability = () => import("@/observability-screen")
const loadPlatform = () => import("@/platform-screens")
const loadDatabase = () => import("@/database-screen")
const loadAddDatabase = () => import("@/add-database")
const loadDatabases = () => import("@/databases-screen")
const loadDomains = () => import("@/domains-screen")
const loadBackups = () => import("@/backups-screen")
const loadBackupStorage = () => import("@/backup-storage-screen")
const loadDatabaseBackups = () => import("@/database-backups-screen")
const loadDatabaseSettings = () => import("@/database-settings-screen")
const loadOldServiceAddress = () => import("@/old-service-address")
const loadSettings = () => import("@/settings-screens")
const routeModuleLoaders = [loadDomains, loadDatabases, loadAddDatabase, loadBackups, loadBackupStorage, loadOverview, loadAddService, loadApplicationActivity, loadNewProject, loadProject, loadProjects, loadDeployment, loadDeployments, loadService, loadServiceLogs, loadServiceMetrics, loadServiceVariables, loadServiceDomains, loadServiceSettings, loadProjectDomains, loadProjectVariables, loadProjectSettings, loadObservability, loadPlatform, loadDatabase, loadDatabaseBackups, loadDatabaseSettings, loadOldServiceAddress, loadSettings]

const OverviewScreen = lazy(() => loadOverview().then((module) => ({ default: module.OverviewScreen })))
const AddServiceScreen = lazy(() => loadAddService().then((module) => ({ default: module.AddServiceScreen })))
const ApplicationActivity = lazy(() => loadApplicationActivity().then((module) => ({ default: module.ApplicationActivity })))
const NewProjectScreen = lazy(() => loadNewProject().then((module) => ({ default: module.NewProjectScreen })))
const ProjectScreen = lazy(() => loadProject().then((module) => ({ default: module.ProjectScreen })))
const ProjectsScreen = lazy(() => loadProjects().then((module) => ({ default: module.ProjectsScreen })))
const AllDeploymentsScreen = lazy(() => loadDeployments().then((module) => ({ default: module.AllDeploymentsScreen })))
const ServiceDeploymentsScreen = lazy(() => loadDeployments().then((module) => ({ default: module.ServiceDeploymentsScreen })))
const DeploymentScreen = lazy(() => loadDeployment().then((module) => ({ default: module.DeploymentScreen })))
const ServiceScreen = lazy(() => loadService().then((module) => ({ default: module.ServiceScreen })))
const ServiceLogsScreen = lazy(() => loadServiceLogs().then((module) => ({ default: module.ServiceLogsScreen })))
const ServiceMetricsScreen = lazy(() => loadServiceMetrics().then((module) => ({ default: module.ServiceMetricsScreen })))
const ServiceVariablesScreen = lazy(() => loadServiceVariables().then((module) => ({ default: module.ServiceVariablesScreen })))
const ServiceDomainsScreen = lazy(() => loadServiceDomains().then((module) => ({ default: module.ServiceDomainsScreen })))
const ServiceSettingsScreen = lazy(() => loadServiceSettings().then((module) => ({ default: module.ServiceSettingsScreen })))
const ProjectDomainsScreen = lazy(() => loadProjectDomains().then((module) => ({ default: module.ProjectDomainsScreen })))
const ProjectVariablesScreen = lazy(() => loadProjectVariables().then((module) => ({ default: module.ProjectVariablesScreen })))
const ProjectSettingsScreen = lazy(() => loadProjectSettings().then((module) => ({ default: module.ProjectSettingsScreen })))
const ObservabilityScreen = lazy(() => loadObservability().then((module) => ({ default: module.ObservabilityScreen })))
const SystemStatusScreen = lazy(() => loadPlatform().then((module) => ({ default: module.SystemStatusScreen })))
const DatabaseScreen = lazy(() => loadDatabase().then((module) => ({ default: module.DatabaseScreen })))
const AddDatabaseScreen = lazy(() => loadAddDatabase().then((module) => ({ default: module.AddDatabaseScreen })))
const DatabasesScreen = lazy(() => loadDatabases().then((module) => ({ default: module.DatabasesScreen })))
const DomainsScreen = lazy(() => loadDomains().then((module) => ({ default: module.DomainsScreen })))
const BackupsScreen = lazy(() => loadBackups().then((module) => ({ default: module.BackupsScreen })))
const BackupStorageScreen = lazy(() => loadBackupStorage().then((module) => ({ default: module.BackupStorageScreen })))
const DatabaseBackupsScreen = lazy(() => loadDatabaseBackups().then((module) => ({ default: module.DatabaseBackupsScreen })))
const DatabaseSettingsScreen = lazy(() => loadDatabaseSettings().then((module) => ({ default: module.DatabaseSettingsScreen })))
const OldServiceAddress = lazy(() => loadOldServiceAddress().then((module) => ({ default: module.OldServiceAddress })))
const GlobalSettings = lazy(() => loadSettings().then((module) => ({ default: module.GlobalSettings })))

function ScreenLoading() {
  return <main className="mx-auto w-full max-w-[1600px] animate-pulse px-4 py-7 sm:px-6 lg:px-8 lg:py-9" aria-busy="true" aria-label="Loading page"><div className="mb-7 h-8 w-52 rounded-md bg-muted" /><div className="h-72 rounded-xl border bg-card" /></main>
}

function NotFoundScreen() {
  return (
    <Page>
      <h1 className="text-title font-semibold tracking-tight">Page not found</h1>
      <Tray title="Nothing at this address">
        <EmptyState action={<Button asChild><Link to="/">Go to Overview</Link></Button>}>The page moved, or the address has a mistake.</EmptyState>
      </Tray>
    </Page>
  )
}

/** An app and a database share these two addresses. Until the type is known, the page of an app shows that it loads. */
function ServiceOrDatabase({ place, settings = false }: { place: ServicePlace; settings?: boolean }) {
  const { data } = useQuery({ queryKey: queryKeys.service(place.serviceID), queryFn: ({ signal }) => api.service(place.serviceID, signal) })
  if (data?.service.service_type === "database") return settings ? <DatabaseSettingsScreen place={place} /> : <DatabaseScreen place={place} />
  return settings ? <ServiceSettingsScreen place={place} /> : <ServiceScreen place={place} />
}

/** The screens that follow docs/design-system.md. */
function newScreen(path: string) {
  if (path === "/") return <OverviewScreen />
  if (path === "/databases") return <DatabasesScreen />
  if (path === "/databases/new") return <AddDatabaseScreen />
  if (path === "/domains") return <DomainsScreen />
  if (path === "/backups") return <BackupsScreen />
  if (path.startsWith("/backups/storage/")) {
    const [id, ...rest] = path.slice("/backups/storage/".length).split("/")
    return id && !rest.length ? <BackupStorageScreen id={id === "new" ? undefined : id} /> : undefined
  }

  const [root, projectID, environmentID, serviceID, tab, deploymentID, ...more] = path.split("/").filter(Boolean)
  if (root === "deployments" && !environmentID) return projectID ? <DeploymentScreen deploymentID={projectID} /> : <AllDeploymentsScreen />
  // The deployments of one project are a filter of all deployments.
  if (root === "projects" && environmentID === "deployments" && !serviceID) return <Navigate replace to={`/deployments?project=${projectID}`} />

  if (root !== "projects" || more.length) return undefined
  if (!projectID) return <ProjectsScreen />
  if (projectID === "new") return environmentID ? undefined : <NewProjectScreen />
  if (!environmentID) return <ProjectScreen projectID={projectID} />
  if (environmentID === "services" && serviceID === "new" && !tab) return <AddServiceScreen projectID={projectID} />
  if (environmentID === "services") {
    if (!serviceID) return <Navigate replace to={`/projects/${projectID}`} />
    if (tab === "deployments" && deploymentID) return <Navigate replace to={`/deployments/${deploymentID}`} />
    return deploymentID ? undefined : <OldServiceAddress projectID={projectID} serviceID={serviceID} tab={tab} />
  }
  if (!serviceID && environmentID === "settings") return <ProjectSettingsScreen projectID={projectID} />
  // These two had no environment in the address. They open the right one.
  if (!serviceID && environmentID === "domains") return <ProjectDomainsScreen projectID={projectID} />
  if (!serviceID && environmentID === "environment") return <ProjectVariablesScreen projectID={projectID} />
  if (oldProjectPages.includes(environmentID)) return undefined
  if (!serviceID) return <ProjectScreen projectID={projectID} environmentID={environmentID} />
  if (!tab && serviceID === "domains") return <ProjectDomainsScreen projectID={projectID} environmentID={environmentID} />
  if (!tab && serviceID === "variables") return <ProjectVariablesScreen projectID={projectID} environmentID={environmentID} />
  const place = { projectID, environmentID, serviceID }
  if (!tab) return <ServiceOrDatabase place={place} />
  if (tab === "deployments") return deploymentID ? <DeploymentScreen deploymentID={deploymentID} /> : <ServiceDeploymentsScreen place={place} />
  if (deploymentID) return undefined
  if (tab === "logs") return <ServiceLogsScreen place={place} />
  if (tab === "metrics") return <ServiceMetricsScreen place={place} />
  if (tab === "variables") return <ServiceVariablesScreen place={place} />
  if (tab === "domains") return <ServiceDomainsScreen place={place} />
  if (tab === "settings") return <ServiceOrDatabase place={place} settings />
  if (tab === "backups") return <DatabaseBackupsScreen place={place} />
}

export default function ApplicationsApp() {
  const { pathname: path } = useLocation()
  useEffect(() => {
    if (import.meta.env.MODE === "test") return
    const warmRoutes = () => { void Promise.allSettled(routeModuleLoaders.map((load) => load())) }
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(warmRoutes, { timeout: 1500 })
      return () => window.cancelIdleCallback(id)
    }
    const id = globalThis.setTimeout(warmRoutes, 250)
    return () => globalThis.clearTimeout(id)
  }, [])
  const observability = path === "/observability"
  const globalSettings = path === "/settings"
  const systemStatus = path === "/health"
  const applicationMatch = path.match(/^\/projects\/([^/]+)/)
  const applicationID = applicationMatch?.[1]
  const applicationBase = applicationID ? "/projects/" + applicationID : ""
  const applicationActivity = path === applicationBase + "/activity"

  // Screens from before docs/design-system.md. A route leaves this list when its screen is rebuilt.
  const oldScreen = systemStatus ? <SystemStatusScreen />
    : globalSettings ? <GlobalSettings />
    : observability ? <ObservabilityScreen />
    : applicationActivity ? <ApplicationActivity applicationID={applicationID!} />
    : undefined

  return (
    <AppShell>
      <Suspense fallback={<ScreenLoading />}>
        {newScreen(path) ?? (oldScreen ? <div className="hf-old-screens">{oldScreen}</div> : <NotFoundScreen />)}
      </Suspense>
    </AppShell>
  )
}
