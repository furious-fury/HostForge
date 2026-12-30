import type { DatabaseBackupDTO, DatabaseEngineDTO, DatabaseInstanceDTO, DatabaseOperationDTO } from "@/api"
import type { Tone } from "@/components/status"
import type { Step } from "@/components/steps"

type Pill = { tone: Tone; label: string }

type Engine = DatabaseEngineDTO["id"]

const engineNames: Record<Engine, string> = { postgresql: "PostgreSQL", mysql: "MySQL", mariadb: "MariaDB", mongodb: "MongoDB", redis: "Redis", valkey: "Valkey" }

export function engineName(engine = "") {
  return engineNames[engine as Engine] ?? (engine || "Database")
}

/** The private URL without its password. The server builds the real one. */
export function hiddenURL(engine: string, user: string, host: string, name = "") {
  const scheme = { mariadb: "mysql", valkey: "redis" }[engine] ?? engine
  return `${scheme}://${user}:••••••••@${host}${name && `/${name}`}`
}

/** The jobs that change whether a database can be used: the pill, and the title of the progress. */
const changes: Record<string, { pill: string; title: string }> = {
  provision: { pill: "Setting up", title: "Setting up the database" },
  start: { pill: "Starting", title: "Starting the database" },
  stop: { pill: "Stopping", title: "Stopping the database" },
  restart: { pill: "Restarting", title: "Restarting the database" },
  restore: { pill: "Restoring", title: "Restoring a backup" },
  upgrade: { pill: "Upgrading", title: "Upgrading the database" },
  delete: { pill: "Deleting", title: "Deleting the database" },
  restore_deleted: { pill: "Setting up", title: "Bringing the database back" },
}

/** The jobs that a database works through as usual. */
const background: Record<string, string> = {
  backup: "Making a backup",
  rotate_credentials: "Changing the password",
}

const steps: Record<string, string> = {
  queued: "Waiting to start",
  docker_connect: "Connecting to Docker",
  network: "Creating the private network",
  volume: "Creating the storage",
  image_pull: "Downloading the database image",
  container_start: "Starting the database",
  readiness: "Waiting until the database answers",
  application_credentials: "Creating the user and password",
}

const instancePills: Record<DatabaseInstanceDTO["status"], Pill> = {
  healthy: { tone: "good", label: "Healthy" },
  provisioning: { tone: "running", label: "Setting up" },
  starting: { tone: "running", label: "Starting" },
  stopping: { tone: "running", label: "Stopping" },
  stopped: { tone: "off", label: "Stopped" },
  unhealthy: { tone: "bad", label: "Not healthy" },
  failed: { tone: "bad", label: "Failed" },
  deleted: { tone: "off", label: "Deleted" },
  purging: { tone: "running", label: "Deleting" },
}

const backupPills: Record<DatabaseBackupDTO["status"], Pill> = {
  queued: { tone: "running", label: "Waiting" },
  running: { tone: "running", label: "Backing up" },
  success: { tone: "good", label: "Saved" },
  failed: { tone: "bad", label: "Failed" },
  cancelled: { tone: "off", label: "Cancelled" },
  deleting: { tone: "running", label: "Deleting" },
}

function sentence(code: string) {
  const words = code.replaceAll("_", " ")
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function databasePill(status: DatabaseInstanceDTO["status"]) {
  return instancePills[status]
}

export function backupPill(status: DatabaseBackupDTO["status"]) {
  return backupPills[status]
}

export function isWorking({ status }: DatabaseOperationDTO) {
  return status === "queued" || status === "running"
}

/** The jobs of one environment, newest first. A job without an instance is for all of them. */
export function databaseJobs(operations: readonly DatabaseOperationDTO[], instanceID: string) {
  return operations
    .filter(({ database_instance_id: id }) => !id || id === instanceID)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
}

/** The job that runs. Without one, the job that has waited longest, because it runs next. */
export function currentJob(jobs: readonly DatabaseOperationDTO[]) {
  // A delete waits for its last backup, but it is what happens to the database.
  return jobs.find((job) => job.operation_type === "delete" && isWorking(job)) ?? jobs.find(({ status }) => status === "running") ?? jobs.filter(({ status }) => status === "queued").at(-1)
}

export function databaseJobTitle({ operation_type }: DatabaseOperationDTO) {
  return changes[operation_type]?.title ?? background[operation_type] ?? sentence(operation_type)
}

export function databaseStepLabel(step: string) {
  return steps[step] ?? sentence(step)
}

// The first of these that an environment has speaks for the whole database.
const mostUrgent: DatabaseInstanceDTO["status"][] = ["failed", "unhealthy", "provisioning", "starting", "stopping", "purging", "stopped", "healthy", "deleted"]

/**
 * One status for all environments of a database. The status of a job, such as
 * "running", is about the job and must never show as the status of the database.
 */
export function databaseOverallPill(instances: readonly Pick<DatabaseInstanceDTO, "status">[], job?: Pick<DatabaseOperationDTO, "operation_type">): Pill {
  const change = job && changes[job.operation_type]
  if (change) return { tone: "running", label: change.pill }
  const status = mostUrgent.find((candidate) => instances.some((instance) => instance.status === candidate))
  return instancePills[status ?? "provisioning"]
}

const deleteSteps = ["Close outside access", "Remove the database", "Free the space"]

/** How far a delete is. The server says "waiting" while it makes the last backup. */
export function deleteProgress(step: string, lastBackup: boolean): Step[] {
  const labels = lastBackup ? ["Last backup", ...deleteSteps] : deleteSteps
  const now = { stopping_work: deleteSteps[0], outside_access: deleteSteps[0], remove_container: deleteSteps[1], free_space: deleteSteps[2] }[step] ?? labels[0]
  return labels.map((label, index) => ({ label, state: index < labels.indexOf(now) ? "done" : label === now ? "running" : "waiting" }))
}

/** The disk space of a database in every environment. Undefined until the server measured it. */
export function usedSpace(instances: readonly DatabaseInstanceDTO[]) {
  return instances.reduce((sum, { storage_used_bytes: bytes = 0 }) => sum + bytes, 0) || undefined
}
