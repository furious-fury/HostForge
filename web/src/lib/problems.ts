import type { AppWithFilesDTO, DatabaseBackupDTO, HostSampleDTO, ScheduledJobDTO, SystemStatusDTO } from "@/api"
import { deploymentFailure } from "@/lib/deployments"
import { formatGigabytes, gibibyte, relativeTime } from "@/lib/format"
import { databaseTabPath, deploymentPath, jobPath, serviceTabPath } from "@/lib/links"
import { jobProblem } from "@/lib/scheduled-jobs"
import type { ServiceRow } from "@/lib/services"

export type Problem = {
  id: string
  tone: "bad" | "warning"
  title: string
  detail: string
  /** The one button that helps. */
  action: { label: string; href: string } | { restart: ServiceRow }
}

type Facts = {
  rows: readonly ServiceRow[]
  /** The backups of each database, newest first, by instance ID. */
  backups: ReadonlyMap<string, readonly DatabaseBackupDTO[]>
  /** The apps with files, and the newest backup of each. */
  files?: readonly AppWithFilesDTO[]
  jobs?: readonly ScheduledJobDTO[]
  sample?: HostSampleDTO
  checks?: SystemStatusDTO["checks"]
}

export function rootDisk(sample: HostSampleDTO) {
  return sample.disks.find((disk) => disk.mount === "/") ?? sample.disks[0]
}

/** Linux keeps a part of the disk for itself, so this can be less than total minus used. */
export function freeSpace({ total_bytes, used_bytes, avail_bytes }: HostSampleDTO["disks"][number]) {
  return avail_bytes ?? total_bytes - used_bytes
}

/** SKIPPED means that this server does not use the check. */
export function failedChecks(checks: SystemStatusDTO["checks"]) {
  return checks.filter((check) => !["RUNNING", "READY", "SKIPPED"].includes(check.status))
}

// The server's own default. A deploy with less free space does not start.
export const freeSpaceForBuilds = 10 * gibibyte

/** Everything that is broken now, in the order of docs/ui-revamp-plan.md, screen 3. */
export function findProblems({ rows, backups, files = [], jobs = [], sample, checks = [] }: Facts): Problem[] {
  const disk = sample && rootDisk(sample)
  const free = disk ? freeSpace(disk) : Infinity

  return [
    ...rows.filter((row) => row.lastDeployment?.status === "FAILED").map((row): Problem => {
      const deployment = row.lastDeployment!
      return {
        id: `deployment/${row.key}`,
        tone: "bad",
        title: `${row.project} / ${row.service}: last deploy failed`,
        detail: `${row.environment}, ${relativeTime(deployment.created_at)}. ${deploymentFailure(deployment)}${row.state === "running" ? " The previous version is still running." : ""}`,
        action: { label: "See what failed", href: deploymentPath(deployment) },
      }
    }),
    ...rows.filter((row) => row.state === "down").map((row): Problem => ({
      id: `service/${row.key}`,
      tone: "bad",
      title: `${row.project} / ${row.service}: ${row.status.label.toLowerCase()}`,
      detail: `${row.environment}. ${row.message ?? "It should run, but it does not."}`,
      action: row.needsDeploy ? { label: "Open service", href: row.href } : { restart: row },
    })),
    ...rows.flatMap((row) => row.domains.flatMap((domain): Problem[] => {
      const action = { label: "Check domain", href: serviceTabPath(row, "domains") }
      if (domain.publish_state === "invalid") return [{ id: `domain/${domain.id}`, tone: "bad", title: `${domain.domain_name} does not work`, detail: domain.publish_error || "HostForge could not add this address to its web server.", action }]
      if (domain.ssl_status === "ERROR") return [{ id: `domain/${domain.id}`, tone: "bad", title: `${domain.domain_name} has no certificate`, detail: domain.last_cert_message || "HostForge could not get one, so HTTPS does not work.", action }]
      return []
    })),
    ...rows.flatMap((row): Problem[] => {
      const ended = (row.instanceID ? backups.get(row.instanceID) ?? [] : []).filter((backup) => backup.status === "success" || backup.status === "failed")
      if (ended[0]?.status !== "failed") return []
      const lastGood = ended.find((backup) => backup.status === "success")
      return [{
        id: `backup/${row.key}`,
        tone: "bad",
        title: `${row.project} / ${row.service}: last backup failed`,
        detail: `${row.environment}, ${relativeTime(ended[0].created_at)}. ${lastGood ? `The last good backup is from ${relativeTime(lastGood.created_at)}.` : "There is no good backup."}`,
        action: { label: "See backups", href: databaseTabPath(row, "backups") },
      }]
    }),
    ...files.filter(({ last_backup }) => last_backup?.status === "failed").map((app): Problem => ({
      id: `files/${app.service_id}/${app.environment_id}`,
      tone: "bad",
      title: `${app.application_name} / ${app.service_name}: last file backup failed`,
      detail: `${app.environment_name}, ${relativeTime(app.last_backup!.created_at)}.`,
      action: { label: "See backups", href: serviceTabPath({ projectID: app.application_id, environmentID: app.environment_id, serviceID: app.service_id }, "backups") },
    })),
    ...jobs.filter(({ enabled, failing }) => enabled && failing).map((job): Problem => ({
      id: `job/${job.id}`,
      tone: "bad",
      title: `${job.application_name} / ${job.service_name}: the job "${job.name}" fails`,
      detail: [`${job.environment_name}.`, job.last_run?.status === "failed" && jobProblem(job.last_run.error_code, job.last_run.exit_code)].filter(Boolean).join(" "),
      action: { label: "See the job", href: jobPath({ projectID: job.application_id, environmentID: job.environment_id, serviceID: job.service_id }, job.id) },
    })),
    ...(disk && free < freeSpaceForBuilds ? [{
      id: "disk",
      tone: "warning" as const,
      title: "The disk is almost full",
      detail: `${formatGigabytes(free)} of ${formatGigabytes(disk.total_bytes)} is free. HostForge needs ${formatGigabytes(freeSpaceForBuilds)} for a build, unless you changed that limit.`,
      action: { label: "See storage", href: "/health" },
    }] : []),
    ...failedChecks(checks).map((check): Problem => ({
      id: `check/${check.id}`,
      tone: check.status === "WARNING" ? "warning" : "bad",
      title: `${check.label}: server check failed`,
      detail: check.detail || "Open Health for the details.",
      action: { label: "Open Health", href: "/health" },
    })),
  ]
}
