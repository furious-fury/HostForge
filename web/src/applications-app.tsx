import { useQuery } from "@tanstack/react-query"
import { lazy, Suspense, useEffect } from "react"
import { Link, Navigate, useLocation } from "react-router-dom"
import { api, queryKeys } from "@/api"
import { Button } from "@/components/ui/button"
import { AppShell } from "@/app-shell"
import { Page, PageLoading } from "@/components/page"
import { EmptyState } from "@/components/states"
import { Tray } from "@/components/tray"
import { oldProjectPages, type ServicePlace } from "@/lib/links"

const loadOverview = () => import("@/overview-screen")
const loadActivity = () => import("@/activity-screen")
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
const loadHealth = () => import("@/health-screen")
const loadDatabase = () => import("@/database-screen")
const loadAddDatabase = () => import("@/add-database")
const loadDatabases = () => import("@/databases-screen")
const loadStorage = () => import("@/storage-screen")
const loadDomains = () => import("@/domains-screen")
const loadBackups = () => import("@/backups-screen")
const loadBackupStorage = () => import("@/backup-storage-screen")
const loadDatabaseBackups = () => import("@/database-backups-screen")
const loadFileBackups = () => import("@/file-backups-screen")
const loadJobs = () => import("@/jobs-screens")
const loadDatabaseSettings = () => import("@/database-settings-screen")
const loadOldServiceAddress = () => import("@/old-service-address")
const loadSettings = () => import("@/settings-screens")
const routeModuleLoaders = [loadStorage, loadDomains, loadDatabases, loadAddDatabase, loadBackups, loadBackupStorage, loadOverview, loadAddService, loadActivity, loadNewProject, loadProject, loadProjects, loadDeployment, loadDeployments, loadService, loadServiceLogs, loadServiceMetrics, loadServiceVariables, loadServiceDomains, loadServiceSettings, loadProjectDomains, loadProjectVariables, loadProjectSettings, loadObservability, loadHealth, loadDatabase, loadDatabaseBackups, loadFileBackups, loadJobs, loadDatabaseSettings, loadOldServiceAddress, loadSettings]

const StorageScreen = lazy(() => loadStorage().then((module) => ({ default: module.StorageScreen })))
const OverviewScreen = lazy(() => loadOverview().then((module) => ({ default: module.OverviewScreen })))
const AddServiceScreen = lazy(() => loadAddService().then((module) => ({ default: module.AddServiceScreen })))
const ActivityScreen = lazy(() => loadActivity().then((module) => ({ default: module.ActivityScreen })))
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
const HealthScreen = lazy(() => loadHealth().then((module) => ({ default: module.HealthScreen })))
const DatabaseScreen = lazy(() => loadDatabase().then((module) => ({ default: module.DatabaseScreen })))
const AddDatabaseScreen = lazy(() => loadAddDatabase().then((module) => ({ default: module.AddDatabaseScreen })))
const DatabasesScreen = lazy(() => loadDatabases().then((module) => ({ default: module.DatabasesScreen })))
const DomainsScreen = lazy(() => loadDomains().then((module) => ({ default: module.DomainsScreen })))
const BackupsScreen = lazy(() => loadBackups().then((module) => ({ default: module.BackupsScreen })))
const BackupStorageScreen = lazy(() => loadBackupStorage().then((module) => ({ default: module.BackupStorageScreen })))
const DatabaseBackupsScreen = lazy(() => loadDatabaseBackups().then((module) => ({ default: module.DatabaseBackupsScreen })))
const FileBackupsScreen = lazy(() => loadFileBackups().then((module) => ({ default: module.FileBackupsScreen })))
const JobsScreen = lazy(() => loadJobs().then((module) => ({ default: module.JobsScreen })))
const JobScreen = lazy(() => loadJobs().then((module) => ({ default: module.JobScreen })))
const AllJobsScreen = lazy(() => loadJobs().then((module) => ({ default: module.AllJobsScreen })))
const AddJobScreen = lazy(() => loadJobs().then((module) => ({ default: module.AddJobScreen })))
const DatabaseSettingsScreen = lazy(() => loadDatabaseSettings().then((module) => ({ default: module.DatabaseSettingsScreen })))
const OldServiceAddress = lazy(() => loadOldServiceAddress().then((module) => ({ default: module.OldServiceAddress })))
const SettingsScreen = lazy(() => loadSettings().then((module) => ({ default: module.SettingsScreen })))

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

const sharedPages = {
  overview: { app: ServiceScreen, database: DatabaseScreen },
  backups: { app: FileBackupsScreen, database: DatabaseBackupsScreen },
  settings: { app: ServiceSettingsScreen, database: DatabaseSettingsScreen },
}

/** An app and a database share these three addresses. Until the type is known, the page of an app shows that it loads. */
function ServiceOrDatabase({ place, page }: { place: ServicePlace; page: keyof typeof sharedPages }) {
  const { data } = useQuery({ queryKey: queryKeys.service(place.serviceID), queryFn: ({ signal }) => api.service(place.serviceID, signal) })
  const Screen = sharedPages[page][data?.service.service_type === "database" ? "database" : "app"]
  return <Screen place={place} />
}

/** The screens that follow docs/design-system.md. */
function screenAt(path: string) {
  if (path === "/") return <OverviewScreen />
  if (path === "/databases") return <DatabasesScreen />
  if (path === "/storage") return <StorageScreen />
  if (path === "/jobs") return <AllJobsScreen />
  if (path === "/jobs/new") return <AddJobScreen />
  if (path === "/databases/new") return <AddDatabaseScreen />
  if (path === "/observability") return <ObservabilityScreen tab="Server" />
  if (path === "/observability/deploys") return <ObservabilityScreen tab="Deploys" />
  if (path === "/observability/requests") return <ObservabilityScreen tab="Requests" />
  if (path === "/activity") return <ActivityScreen />
  if (path === "/settings") return <SettingsScreen tab="General" />
  if (path === "/settings/address") return <SettingsScreen tab="Address" />
  if (path === "/settings/cleanup") return <SettingsScreen tab="Cleanup" />
  if (path === "/settings/notifications") return <SettingsScreen tab="Notifications" />
  if (path === "/settings/git") return <SettingsScreen tab="Git providers" />
  if (path === "/settings/access") return <SettingsScreen tab="Access" />
  if (path === "/health") return <HealthScreen />
  if (path === "/domains") return <DomainsScreen />
  if (path === "/backups") return <BackupsScreen />
  if (path.startsWith("/backups/storage/")) {
    const [id, ...rest] = path.slice("/backups/storage/".length).split("/")
    return id && !rest.length ? <BackupStorageScreen id={id === "new" ? undefined : id} /> : undefined
  }

  const [root, projectID, environmentID, serviceID, tab, itemID, ...more] = path.split("/").filter(Boolean)
  if (root === "deployments" && !environmentID) return projectID ? <DeploymentScreen deploymentID={projectID} /> : <AllDeploymentsScreen />
  // The deployments and the activity of one project are a filter of the full list.
  if (root === "projects" && environmentID === "deployments" && !serviceID) return <Navigate replace to={`/deployments?project=${projectID}`} />
  if (root === "projects" && environmentID === "activity" && !serviceID) return <Navigate replace to={`/activity?project=${projectID}`} />

  if (root !== "projects" || more.length) return undefined
  if (!projectID) return <ProjectsScreen />
  if (projectID === "new") return environmentID ? undefined : <NewProjectScreen />
  if (!environmentID) return <ProjectScreen projectID={projectID} />
  if (environmentID === "services" && serviceID === "new" && !tab) return <AddServiceScreen projectID={projectID} />
  if (environmentID === "services") {
    if (!serviceID) return <Navigate replace to={`/projects/${projectID}`} />
    if (tab === "deployments" && itemID) return <Navigate replace to={`/deployments/${itemID}`} />
    return itemID ? undefined : <OldServiceAddress projectID={projectID} serviceID={serviceID} tab={tab} />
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
  if (!tab) return <ServiceOrDatabase place={place} page="overview" />
  if (tab === "deployments") return itemID ? <DeploymentScreen deploymentID={itemID} /> : <ServiceDeploymentsScreen place={place} />
  if (tab === "jobs") return itemID === "new" ? <AddJobScreen place={place} /> : itemID ? <JobScreen key={itemID} place={place} jobID={itemID} /> : <JobsScreen place={place} />
  if (itemID) return undefined
  if (tab === "logs") return <ServiceLogsScreen place={place} />
  if (tab === "metrics") return <ServiceMetricsScreen place={place} />
  if (tab === "variables") return <ServiceVariablesScreen place={place} />
  if (tab === "domains") return <ServiceDomainsScreen place={place} />
  if (tab === "settings") return <ServiceOrDatabase place={place} page="settings" />
  if (tab === "backups") return <ServiceOrDatabase place={place} page="backups" />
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

  return (
    <AppShell>
      <Suspense fallback={<PageLoading />}>
        {screenAt(path) ?? <NotFoundScreen />}
      </Suspense>
    </AppShell>
  )
}
