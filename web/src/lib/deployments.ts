import type { DeploymentDTO, DeploymentStepDTO, DeployStepStatsDTO } from "@/api"
import type { LogLine } from "@/components/log-view"
import type { Step } from "@/components/steps"
import type { Tone } from "@/components/status"
import { elapsedTime } from "@/lib/format"

export function isRunning(deployment: DeploymentDTO) {
  return deployment.status === "QUEUED" || deployment.status === "BUILDING"
}

export function deploymentResult(deployment: DeploymentDTO): { tone: Tone; label: string } {
  switch (deployment.status) {
    case "QUEUED": return { tone: "off", label: "Waiting" }
    case "BUILDING": return { tone: "running", label: "Deploying" }
    case "SUCCESS": return { tone: "good", label: deployment.is_active ? "Live" : "Deployed" }
    case "FAILED": return { tone: "bad", label: "Failed" }
    case "CANCELLED": return { tone: "off", label: "Cancelled" }
  }
}

// The server saves the reason as a code. docs/ui-revamp-plan.md, screen 14.
const failures = new Map([
  ["clone_failed", "HostForge could not get the code from GitHub."],
  ["commit_checkout_failed", "HostForge could not get this version of the code from GitHub."],
  ["git_auth_prepare_failed", "HostForge could not get the code from GitHub."],
  ["invalid_root_directory", "The root folder is not a folder of the repository."],
  ["railpack_build_failed", "The build stopped."],
  ["health_check_failed", "The app started but did not answer on its health path."],
  ["pre_deploy_failed", "The command before the deploy failed."],
  ["run_container_failed", "The app did not start."],
  ["compose_file_refused", "HostForge cannot run the Compose file."],
  ["compose_build_failed", "A part of the app was not built."],
  ["compose_start_failed", "A part of the app did not start."],
  ["compose_part_failed", "A part of the app started, but did not keep running."],
  ["app_storage_failed", "The server could not prepare the storage of the app."],
  ["database_binding_variable_conflict", "A database and a variable use the same name."],
  ["low_disk_space", "There is not enough free space to build."],
  ["disk_space_check_failed", "HostForge could not check the free space."],
  ["interrupted", "HostForge stopped before this deploy ended."],
  ["enqueue_failed", "HostForge could not put this deploy in line."],
])

export function deploymentFailure(deployment: DeploymentDTO) {
  return failures.get(deployment.error_message ?? "") ?? "The log says why."
}

// `end` is the server step that finishes the step on screen.
const stepsOnScreen = [
  { label: "Get code", records: ["clone", "checkout"], end: "clone" },
  { label: "Build", records: ["disk_check", "railpack_build"], end: "railpack_build" },
  { label: "Command", records: ["pre_deploy"], end: "pre_deploy" },
  { label: "Start", records: ["container_start"], end: "container_start" },
  { label: "Health check", records: ["health_check"], end: "health_check" },
  { label: "Go live", records: ["platform_domain", "cutover"], end: "cutover" },
]

/** Only a deploy with a command has the step for it. */
function stepsOf(deployment: DeploymentDTO) {
  return stepsOnScreen.filter(({ label }) => label !== "Command" || deployment.pre_deploy_command)
}

function stepOf(record: DeploymentStepDTO, steps = stepsOnScreen) {
  return steps.findIndex(({ records }) => records.includes(record.step))
}

/** The place in the steps where a deploy is, or where it stopped. */
function currentStep(records: readonly DeploymentStepDTO[], steps: typeof stepsOnScreen) {
  const failed = records.find((record) => record.status === "failed" && stepOf(record, steps) >= 0)
  if (failed) return stepOf(failed, steps)
  return steps.reduce((next, { end }, index) => records.some((record) => record.step === end && record.status === "ok") ? index + 1 : next, 0)
}

/** The records of the server, in the steps on screen. A step that never ran has no row. */
export function stepStats(records: readonly DeployStepStatsDTO[]) {
  return stepsOnScreen.flatMap(({ label, records: names, end }) => {
    const own = records.filter(({ step }) => names.includes(step))
    if (!own.length) return []
    const main = own.find(({ step }) => step === end)
    return [{ label, typical: main?.typical_ms ?? 0, longest: main?.longest_ms ?? 0, failed: own.reduce((sum, { failed }) => sum + failed, 0) }]
  })
}

/**
 * The steps of a deploy. The server saves a step only when it ends, so the
 * running step is the first one without a result. It never saves the last one:
 * a deploy that worked went live.
 */
export function deploymentSteps(deployment: DeploymentDTO, records: readonly DeploymentStepDTO[]): Step[] {
  const steps = stepsOf(deployment)
  const current = deployment.status === "SUCCESS" ? steps.length : currentStep(records, steps)
  const ended = !isRunning(deployment)

  return steps.map(({ label, records: names }, index) => {
    const time = records.filter((record) => names.includes(record.step)).reduce((sum, record) => sum + record.duration_ms, 0)
    const shown = time ? elapsedTime(time) : undefined
    // The storage of the app comes before the command, and can stop the deploy.
    const skipped = label === "Command" && deployment.status === "FAILED" && !records.some((record) => names.includes(record.step))
    if (index < current && !skipped) return { label, state: "done", time: shown }
    if (index === current && deployment.status === "BUILDING") return { label, state: "running" }
    if (index === current && deployment.status === "FAILED") return { label, state: "failed", time: shown }
    return { label, state: ended ? "skipped" : "waiting" }
  })
}

/** "Build failed". Without a saved step, nobody can say which one it was. */
export function failureTitle(deployment: DeploymentDTO, records: readonly DeploymentStepDTO[]) {
  const known = deployment.error_message === "git_auth_prepare_failed" || records.some((record) => stepOf(record) >= 0)
  const steps = stepsOf(deployment)
  return `${known ? steps[Math.min(currentStep(records, steps), steps.length - 1)].label : "Deploy"} failed`
}

const triggers: Record<string, string> = { manual: "You", webhook: "Push", redeploy: "Redeploy", rollback: "Rollback" }

/** What started a deploy. */
export function startedBy({ trigger }: DeploymentDTO) {
  return triggers[trigger] ?? trigger
}

export function shortHash(deployment: DeploymentDTO) {
  return deployment.commit_hash.slice(0, 7)
}

/** From the click or push until the end. It includes the time in line. */
export function deploymentTime(deployment: DeploymentDTO, now = Date.now()) {
  return elapsedTime((isRunning(deployment) ? now : Date.parse(deployment.updated_at)) - Date.parse(deployment.created_at))
}

const errorWords = /\b(?:error|failed|failure|fatal|panic|exception)\b|\bERR!/i
const noErrors = /\b0 (?:errors?|failed|failures?)\b/i

export function logLines(text: string): LogLine[] {
  const lines = text.replace(/\r?\n$/, "").split(/\r?\n/)
  if (lines.length === 1 && !lines[0]) return []
  return lines.map((line, id) => ({ id, text: line, error: errorWords.test(line) && !noErrors.test(line) }))
}

const linesAroundError = 12

/** The part of the log to read first after a failure: from the first error near the end. */
export function errorExcerpt(lines: readonly LogLine[]) {
  const end = lines.filter(({ text }) => text.trim()).slice(-60)
  const first = end.findIndex(({ error }) => error)
  if (first < 0) return end.slice(-linesAroundError)
  const start = Math.max(0, Math.min(first - 2, end.length - linesAroundError))
  return end.slice(start, start + linesAroundError)
}
