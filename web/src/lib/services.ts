import type { api, ApplicationDTO, AppRuntimeDTO, DatabaseInstanceDTO, DeploymentDTO, DomainDTO, ServiceEnvironmentStateDTO } from "@/api"
import type { Tone } from "@/components/status"
import { isRunning } from "@/lib/deployments"
import { servicePath, serviceTabPath } from "@/lib/links"

export type ProjectDetail = Awaited<ReturnType<typeof api.application>>
export type ServiceDetail = Awaited<ReturnType<typeof api.service>>

/** What a service does now. "down" means it should run, but does not. */
export type ServiceState = "running" | "changing" | "down" | "stopped" | "not deployed"

/** One service in one environment. */
export type ServiceRow = {
  key: string
  projectID: string
  project: string
  serviceID: string
  service: string
  environmentID: string
  environment: string
  /** Set for a database. */
  instanceID?: string
  state: ServiceState
  status: { tone: Tone; label: string }
  /** Why it is down, in full sentences. */
  message?: string
  /** The container is gone, so a restart cannot work. */
  needsDeploy?: boolean
  canDeploy: boolean
  /** When its settings changed last. */
  changedAt: string
  lastDeployment?: DeploymentDTO
  liveDeploymentID?: string
  /** The public address of an app. */
  url?: string
  /** Where apps on this server reach a database. */
  internalAddress?: string
  domains: DomainDTO[]
  href: string
  logsHref: string
}

const databaseStates: Record<DatabaseInstanceDTO["status"], { state: ServiceState; tone: Tone; label: string } | null> = {
  healthy: { state: "running", tone: "good", label: "Running" },
  provisioning: { state: "changing", tone: "running", label: "Setting up" },
  starting: { state: "changing", tone: "running", label: "Starting" },
  stopping: { state: "changing", tone: "running", label: "Stopping" },
  stopped: { state: "stopped", tone: "off", label: "Stopped" },
  unhealthy: { state: "down", tone: "bad", label: "Not healthy" },
  failed: { state: "down", tone: "bad", label: "Failed" },
  deleted: null,
  purging: null,
}

export function newestFirst(deployments: readonly DeploymentDTO[]) {
  return [...deployments].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
}

/** `deployments` must be newest first. */
export function serviceRows(projects: readonly ProjectDetail[], serviceDetails: readonly ServiceDetail[], deployments: readonly DeploymentDTO[]): ServiceRow[] {
  return projects.flatMap(({ application, environments, services, service_bindings, database_instances }) => services.flatMap((service) => {
    const shared = { projectID: application.id, project: application.name, serviceID: service.id, service: service.name, changedAt: service.updated_at }

    return environments.flatMap((environment): ServiceRow[] => {
      const place = { ...shared, key: `${service.id}/${environment.id}`, environmentID: environment.id, environment: environment.name }

      if (service.service_type === "database") {
        const instance = database_instances?.[service.id]?.find((item) => item.environment_id === environment.id)
        const known = instance && databaseStates[instance.status]
        if (!instance || !known) return []
        const { state, ...status } = known.state === "stopped" && instance.desired_state === "running" ? { state: "down" as const, tone: "bad" as const, label: "Stopped" } : known
        return [{ ...place, instanceID: instance.id, state, status, message: instance.health_message && `Its health check says: ${instance.health_message.replaceAll("_", " ")}.`, canDeploy: false, domains: [], href: servicePath(place), internalAddress: `${instance.network_alias}:${instance.internal_port}`, logsHref: servicePath(place) + "#log" }]
      }

      const binding = service_bindings[service.id]?.find((item) => item.environment_id === environment.id)
      if (!binding || (!binding.branch && !binding.active_deployment_id)) return []
      const detail = serviceDetails.find((item) => item.service.id === service.id)?.environment_states.find((item) => item.environment_id === environment.id)
      const lastDeployment = deployments.find((item) => item.service_id === service.id && item.environment_id === environment.id)
      const now = appState(binding.active_deployment_id, binding.desired_state, detail?.current_container, lastDeployment && isRunning(lastDeployment))
      return [{
        ...place,
        ...now,
        canDeploy: Boolean(binding.branch),
        lastDeployment,
        liveDeploymentID: binding.active_deployment_id || undefined,
        url: detail?.public_url,
        domains: detail?.domains ?? [],
        href: servicePath(place),
        logsHref: serviceTabPath(place, "logs"),
      }]
    })
  }))
}

/**
 * What one app does now. Docker's answer decides. Without it, the last thing
 * that HostForge did to the container does.
 */
export function appState(liveDeploymentID: string, desired: "running" | "stopped", container?: ServiceEnvironmentStateDTO["current_container"], deploying = false): Pick<ServiceRow, "state" | "status" | "message" | "needsDeploy"> {
  if (!liveDeploymentID) return { state: "not deployed", status: { tone: "off", label: "Not deployed" } }
  if (desired === "stopped") return { state: "stopped", status: { tone: "off", label: "Stopped" } }
  const now = container?.runtime?.state ?? (!container || container.status === "RUNNING" ? "running" : "stopped")
  const inPart = (message?: string) => container?.part_down ? [`The part ${container.part_down} does not run.`, message].filter(Boolean).join(" ") : message
  if (now === "crashing") return { state: "down", status: { tone: "bad", label: "Crashing" }, message: inPart(crashMessage(container?.runtime)) }
  if (now === "missing") return { state: "down", status: { tone: "bad", label: "Not running" }, message: inPart("Its container is gone. Deploy it again."), needsDeploy: true }
  // A deploy stops the old version of an app with storage before it starts the new one.
  if (now === "stopped" && deploying) return { state: "changing", status: { tone: "running", label: "Updating" } }
  if (now === "stopped") return { state: "down", status: { tone: "bad", label: "Not running" }, message: inPart(container?.runtime?.out_of_memory ? "It ran out of memory." : undefined) }
  return { state: "running", status: { tone: "good", label: "Running" } }
}

function crashMessage({ restarts, exit_code, out_of_memory }: Partial<AppRuntimeDTO> = {}) {
  const reason = out_of_memory ? "It ran out of memory." : exit_code ? `It ended with exit code ${exit_code}.` : "It ended by itself."
  return `${reason} Docker started it again ${restarts === 1 ? "once" : `${restarts} times`}. Its logs can say why.`
}

/** The last change is the last deploy, or the last change of its settings. */
const lastChange = ({ lastDeployment, changedAt }: ServiceRow) => Math.max(Date.parse(changedAt), lastDeployment ? Date.parse(lastDeployment.created_at) : 0)

export function recentServices(rows: readonly ServiceRow[], count: number) {
  return [...rows].sort((a, b) => lastChange(b) - lastChange(a)).slice(0, count)
}

export function isDeploying(row: ServiceRow) {
  return Boolean(row.lastDeployment && isRunning(row.lastDeployment))
}

/**
 * The health of one environment in the list of projects, or nothing when it is
 * empty. The counts of the server miss a crash, so they are only for a project
 * without rows, such as an archived one.
 */
export function environmentHealth(counts: Pick<NonNullable<ApplicationDTO["environment_health"]>[number], "configured_count" | "service_count" | "running_count">, rows: readonly ServiceRow[]): ServiceRow["status"] | undefined {
  const count = (state: ServiceState) => rows.filter((row) => row.state === state).length
  const total = rows.length || (counts.configured_count ?? counts.service_count)
  const running = rows.length ? count("running") : counts.running_count
  const down = count("down")
  if (!total) return undefined
  if (down) return { tone: "bad", label: `${down} failed` }
  if (running === total) return { tone: "good", label: "Running" }
  if (running) return { tone: "off", label: `${running} of ${total} running` }
  if (count("changing")) return { tone: "running", label: "Starting" }
  if (rows.length && count("not deployed") === total) return { tone: "off", label: "Not deployed" }
  return { tone: "off", label: "Stopped" }
}

/** One status for all environments of a project. What was never deployed counts only when nothing was. */
export function projectHealth(project: Pick<ApplicationDTO, "environment_health">, rows: readonly ServiceRow[]): ServiceRow["status"] {
  const deployed = rows.filter(({ state }) => state !== "not deployed")
  const sum = (key: "service_count" | "running_count") => (project.environment_health ?? []).reduce((total, environment) => total + (key === "service_count" ? environment.configured_count ?? environment.service_count : environment.running_count), 0)
  return environmentHealth({ service_count: sum("service_count"), running_count: sum("running_count") }, deployed.length ? deployed : rows) ?? { tone: "off", label: "Nothing deployed" }
}
