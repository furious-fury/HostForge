import type { ScheduledJobDTO, ScheduledJobRunDTO } from "@/api"
import type { Tone } from "@/components/status"
import { scheduleText } from "@/lib/backup-schedule"
import { elapsedTime, knownTime } from "@/lib/format"

const problems: Record<string, string> = {
  scheduled_job_not_found: "This job does not exist any more.",
  scheduled_job_name_taken: "Another job of this app has this name.",
  scheduled_job_name_invalid: "Use a name of 1 to 60 characters.",
  scheduled_job_command_invalid: "Use a command of 1 to 2000 characters.",
  scheduled_job_schedule_invalid: "This schedule or time zone does not work. Check that its date exists.",
  scheduled_job_timeout_invalid: "Use a time limit from 1 to 1440 minutes.",
  scheduled_job_busy: "This job runs now. Wait until it ends, or stop it.",
  scheduled_job_restore_runs: "A restore replaces the files or a database of this app now. Try again when that is done.",
  scheduled_job_compose: "Docker Compose apps cannot have scheduled jobs yet.",
  scheduled_job_start_failed: "The command could not start. The output says why.",
  scheduled_job_no_version: "The app has no live version yet. Deploy it first.",
  scheduled_job_timeout: "It took longer than its time limit, so HostForge stopped it.",
  scheduled_job_out_of_memory: "It used more memory than the app may use.",
  scheduled_job_exit_code: "The command ended with an error.",
  interrupted: "HostForge restarted before the end, so this run stopped.",
}

/** A server code about a scheduled job, in words. Undefined for other codes. */
export function jobProblem(code = "", exitCode?: number): string | undefined {
  if (code === "scheduled_job_exit_code" && exitCode !== undefined) return `The command ended with exit code ${exitCode}.`
  return problems[code]
}

const results: Record<ScheduledJobRunDTO["status"], { tone: Tone; label: string }> = {
  queued: { tone: "running", label: "Waiting" },
  running: { tone: "running", label: "Running" },
  success: { tone: "good", label: "Worked" },
  failed: { tone: "bad", label: "Failed" },
  cancelled: { tone: "off", label: "Stopped" },
}

export function runResult({ status }: ScheduledJobRunDTO) {
  return results[status]
}

export function isRunningJob(run?: ScheduledJobRunDTO | null) {
  return run?.status === "queued" || run?.status === "running"
}

/** "2m 05s". Undefined for a run that did not start. */
export function runTime(run: ScheduledJobRunDTO, now = Date.now()) {
  const start = knownTime(run.started_at)
  if (!start) return undefined
  const end = knownTime(run.completed_at)
  return elapsedTime((end ? Date.parse(end) : now) - Date.parse(start))
}

/** "Every day at 02:00 (UTC)". A short time means the same everywhere. */
export function jobTimes({ schedule, timezone }: Pick<ScheduledJobDTO, "schedule" | "timezone">) {
  const text = scheduleText(schedule)
  return / at |^Cron/.test(text) ? `${text} (${timezone})` : text
}
