import type { PlatformEventDTO } from "@/api"
import { fileBackupProblem } from "@/lib/file-backups"
import { errorText } from "@/lib/format"
import { databaseTabPath, servicePath, serviceTabPath } from "@/lib/links"
import { jobProblem } from "@/lib/scheduled-jobs"

/** The words in the page address. The server knows the same ones. */
export const activityKinds = [
  { value: "projects", label: "Projects and services" },
  { value: "domains", label: "Domains" },
  { value: "databases", label: "Databases" },
  { value: "backups", label: "Backups" },
  { value: "settings", label: "Settings" },
] as const

export type ActivityKind = (typeof activityKinds)[number]["value"]

// The work, and what it leaves behind.
const work: Record<string, readonly [string, string]> = {
  "provision": ["Creating the database", "Database created"],
  "start": ["Starting the database", "Database started"],
  "stop": ["Stopping the database", "Database stopped"],
  "restart": ["Restarting the database", "Database restarted"],
  "upgrade": ["Updating the database", "Database updated"],
  "rotate credentials": ["Changing the database password", "Database password changed"],
  "delete": ["Deleting the database", "Database deleted"],
  "purge": ["Deleting the database", "Database deleted"],
  "restore deleted": ["Bringing back the database", "Deleted database is back"],
  "backup": ["Backup", "Backup saved"],
  "restore": ["Restore", "Backup restored"],
  "create connection": ["Turning on outside access", "Outside access turned on"],
  "enable connection": ["Turning on outside access", "Outside access turned on"],
  "disable connection": ["Turning off outside access", "Outside access turned off"],
  "revoke connection": ["Turning off outside access", "Outside access turned off"],
  "expire connection": ["Turning off outside access", "Outside access ended"],
  "update connection": ["Changing outside access", "Outside access changed"],
  "rotate connection": ["Changing the outside access password", "Outside access password changed"],
  "retire credential": ["Removing the old outside access password", "Old outside access password removed"],
  "reconcile route": ["Refreshing outside access", "Outside access refreshed"],
}

// What the server writes, in the words of the screens.
const plain: Record<string, string> = {
  "Application created": "Project created",
  "Application updated": "Project updated",
  "Application deleted": "Project deleted",
  "Environment variable replaced": "Variable saved",
  "Environment variable deleted": "Variable deleted",
  "Service environment updated": "Service settings changed",
  "Platform domain changed": "Platform domain changed",
  "Platform domain generated": "Free address added",
  "Caddy routes synchronized": "Routes synced",
  "Onboarding completed": "Setup finished",
  "Server settings updated": "Server settings changed",
  "GitHub App configured": "GitHub connected",
  "GitHub App credentials removed": "GitHub disconnected",
  "GitHub installations synchronized": "GitHub access refreshed",
  "Database deleted; volumes retained": "Database deleted",
  "Database backup deleted": "Backup deleted",
  "Database backup policy updated": "Backup schedule changed",
  "File backup schedule updated": "Backup schedule changed",
  "Backup of files deleted": "Backup deleted",
  "Backup of files downloaded": "Backup downloaded",
  "Database app connection created": "App connected to the database",
  "Database app connection updated": "App connection changed",
  "Database app connection deleted": "App connection removed",
  "Backup destination connected": "Backup bucket added",
  "Backup destination connection failed": "Adding a backup bucket failed",
  "Backup destination updated": "Backup bucket changed",
  "Backup destination update probe failed": "Changing a backup bucket failed",
  "Backup destination verified": "Backup bucket works",
  "Backup destination verification failed": "Backup bucket does not work",
  "Backup destination deleted": "Backup bucket removed",
}

function finishedWork({ message }: PlatformEventDTO) {
  const [, name = "", end] = message.match(/^(?:Database|File) (.+) (success|failed|cancelled)$/) ?? []
  return work[name] ? { name, end, words: work[name] } : undefined
}

export function activityKind(event: PlatformEventDTO): ActivityKind {
  const type = event.event_type
  if (type === "domain") return "domains"
  if (type === "configuration" || type === "integration" || type === "access" || type === "server_disk") return "settings"
  if (/^(database|file)_(backup|restore)/.test(type) || ["backup", "restore"].includes(finishedWork(event)?.name ?? "")) return "backups"
  return type.startsWith("database") ? "databases" : "projects"
}

export function activityTitle(event: PlatformEventDTO) {
  const done = finishedWork(event)
  if (done) return done.end === "success" ? done.words[1] : `${done.words[0]} ${done.end === "failed" ? "failed" : "was cancelled"}`
  return plain[event.message] ?? event.message
}

export function activityFailed({ status = "" }: PlatformEventDTO) {
  return ["failed", "error", "warning"].includes(status.toLowerCase())
}

/** Something that broke by itself, so nothing that somebody did has failed. */
export function activityProblem(event: PlatformEventDTO) {
  return activityFailed(event) && isWatched(event)
}

// The server looks at the apps and the disk all the time.
const isWatched = ({ event_type }: PlatformEventDTO) => event_type === "app_health" || event_type === "server_disk"

/** The thing that changed, when its project and service do not name it. */
export function activitySubject(event: PlatformEventDTO) {
  const { event_type: type, message, detail = "", application_name, service_name } = event
  if (message === "Platform domain changed") return detail.replace(" -> ", " → ")
  // The rest of these details is an ID, a date or the name of a branch.
  const named = ["application", "service", "domain", "configuration", "access", "scheduled_job", "database_backup_storage"].includes(type) || message === "Database deleted"
  if (!named || message === "Service environment updated" || /^[0-9a-f]{32}$/.test(detail)) return ""
  const name = type === "database_backup_storage" ? detail.replace(/:[^:]*$/, "") : detail.split(";")[0]
  return name === application_name || name === service_name ? "" : name
}

export function activityPlace({ application_name, environment_name, service_name }: PlatformEventDTO) {
  return [[application_name, service_name].filter(Boolean).join(" / "), environment_name].filter(Boolean).join(", ")
}

export function activityReason(event: PlatformEventDTO) {
  if (isWatched(event)) return event.detail ?? ""
  if (event.error_code) return (event.event_type === "scheduled_job" ? jobProblem(event.error_code) : fileBackupProblem(event.error_code)) ?? errorText(new Error(event.error_code))
  return activityFailed(event) && event.detail?.includes("caddy_sync_failed") ? "Its addresses could not be removed from Caddy. Sync the routes in Health." : ""
}

/** The page of the thing that changed. Nothing when it does not exist any more. */
export function activityHref(event: PlatformEventDTO) {
  const { event_type: type, message, application_id: projectID, environment_id: environmentID, service_id: serviceID } = event
  if (type === "database_backup_storage") return "/backups"
  if (type === "integration") return "/settings/git"
  if (type === "access") return "/settings/access"
  if (message === "Platform domain changed" || message === "Onboarding completed") return "/settings/address"
  if (message.startsWith("Notification channel")) return "/settings/notifications"
  if (message === "Server settings updated") return "/settings"
  if (type === "server_disk" || message === "Caddy routes synchronized") return "/health"
  if (!projectID || event.application_deleted) return undefined

  const project = `/projects/${projectID}`
  const variable = message.startsWith("Environment variable")
  if (!event.service_type || !serviceID) {
    if (!environmentID || !event.environment_name) return project
    return `${project}/${environmentID}${type === "domain" ? "/domains" : variable ? "/variables" : ""}`
  }
  // An address without an environment opens the right one.
  if (!environmentID || !event.environment_name) return `${project}/services/${serviceID}`
  const place = { projectID, environmentID, serviceID }
  if (event.service_type === "database") return activityKind(event) === "backups" ? databaseTabPath(place, "backups") : servicePath(place)
  if (type.startsWith("file_")) return serviceTabPath(place, "backups")
  if (type === "scheduled_job") return serviceTabPath(place, "jobs")
  if (type === "app_health") return serviceTabPath(place, "logs")
  if (type === "domain") return serviceTabPath(place, "domains")
  if (variable) return serviceTabPath(place, "variables")
  return type === "configuration" ? serviceTabPath(place, "settings") : servicePath(place)
}
