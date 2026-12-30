import type { DeploymentDTO } from "@/api"
import type { ProjectDetail, ServiceRow } from "@/lib/services"

const week = 7 * 24 * 60 * 60_000

/** How many deployments the server sends at once, see useDeployments. */
const listLimit = 100

/** A service counts once for each environment where it is, like the rows of a list. */
export function overviewTotals(projects: readonly ProjectDetail[], rows: readonly ServiceRow[], deployments: readonly DeploymentDTO[], now = Date.now()) {
  const databases = rows.filter(({ instanceID }) => instanceID).length
  const running = rows.filter(({ state }) => state === "running").length
  const failed = rows.filter(({ state }) => state === "down").length
  const recent = deployments.filter(({ created_at }) => now - Date.parse(created_at) < week)
  return {
    projects: projects.length,
    environments: projects.reduce((sum, { environments }) => sum + environments.length, 0),
    services: rows.length,
    apps: rows.length - databases,
    databases,
    running,
    failed,
    /** Stopped, not deployed yet, or on the way to another state. */
    idle: rows.length - running - failed,
    deploys: recent.length,
    deploysAreMore: recent.length >= listLimit,
    failedDeploys: recent.filter(({ status }) => status === "FAILED").length,
  }
}
