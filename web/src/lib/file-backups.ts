import type { FileFolderDTO, FileRestoreDTO } from "@/api"
import type { Step } from "@/components/steps"
import { readSchedule } from "@/lib/backup-schedule"
import { formatSize } from "@/lib/format"

const problems: Record<string, string> = {
  file_backup_busy: "A backup or a restore of this app already runs. Wait until it ends.",
  file_backup_unusable: "This backup is not complete, so it has no files.",
  file_backup_no_files: "The app has no folder with files yet. A folder starts with the next deploy.",
  file_backup_no_schedule: "Save the schedule first, so the backup knows where to go.",
  backup_destination_not_found: "The bucket is not in HostForge any more. Pick another one.",
  backup_schedule_invalid: "This schedule or time zone does not work. Check that its date exists.",
  file_backup_disk_full: "The server has too little free disk space. Free some space and try again.",
  file_backup_bucket_failed: "HostForge could not open the bucket. Test it on the Backups page.",
  file_backup_upload_failed: "The upload to the bucket stopped before its end. Test the bucket on the Backups page.",
  file_backup_copy_failed: "HostForge could not copy the files. An app that keeps its SQLite file locked can cause this.",
  file_backup_needs_linux: "Backups of files work only when HostForge runs on Linux.",
  file_backup_app_deleted: "The app does not exist any more. You can still download the files.",
  file_restore_job_runs: "A scheduled job of this app runs now, and it can change the files. Wait until it ends, or stop it on the Jobs tab.",
  file_restore_safety_failed: "The backup of the files you have now failed, so HostForge changed nothing.",
  file_restore_disk_full: "The server has too little free disk space for the old files. HostForge changed nothing.",
  file_restore_download_failed: "HostForge could not read the whole backup from the bucket. It changed nothing.",
  file_restore_stop_failed: "The app did not stop, so HostForge changed nothing.",
  file_restore_replace_failed: "HostForge could not put all files in place. The backup from just before the restore has the files you had.",
  interrupted: "HostForge restarted before the end. Try again.",
}

/** A server code about the files of an app, in words. Undefined for other codes. */
export function fileBackupProblem(code: string): string | undefined {
  return problems[code]
}

/** The size of all folders. Undefined when the server did not measure all of them. */
export function filesSize(folders: readonly FileFolderDTO[]) {
  if (!folders.length || folders.some(({ size_bytes }) => size_bytes === undefined)) return undefined
  return folders.reduce((sum, { size_bytes = 0 }) => sum + size_bytes, 0)
}

/** How many backups exist at the same time. Undefined for a cron schedule. */
export function keptBackups(schedule: string, days: number) {
  const { every } = readSchedule(schedule)
  return every === "5m" ? days * 288 : every === "1h" ? days * 24 : every === "6h" ? days * 4 : every === "day" ? days : every === "week" ? Math.ceil(days / 7) : undefined
}

/** "30 backups, up to 1.3 GB". Every backup is a full copy. */
export function spaceForBackups(schedule: string, days: number, size?: number) {
  const count = keptBackups(schedule, days)
  if (!count) return undefined
  return `${count} ${count === 1 ? "backup" : "backups"}${size === undefined ? "" : `, up to ${formatSize(count * size)}`}`
}

const restoreSteps = { safety_backup: "Back up the files you have now", download: "Get the backup", replace: "Replace the files" }

export function restoreProgress({ step }: Pick<FileRestoreDTO, "step">): Step[] {
  const keys = Object.keys(restoreSteps)
  const now = keys.indexOf(step)
  return Object.values(restoreSteps).map((label, index) => ({ label, state: index < now ? "done" : index === now ? "running" : "waiting" }))
}
