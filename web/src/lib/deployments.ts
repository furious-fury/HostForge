import type { DeploymentDTO, DeploymentStepDTO } from "@/api"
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
  ["git_auth_prepare_failed", "HostForge could not get the code from GitHub."],
  ["railpack_build_failed", "The build stopped."],
  ["health_check_failed", "The app started but did not answer on its health path."],
  ["run_container_failed", "The app did not start."],
  ["database_binding_variable_conflict", "A database and a variable use the same name."],
  ["low_disk_space", "There is not enough free space to build."],
  ["disk_space_check_failed", "HostForge could not check the free space."],
])

export function deploymentFailure(deployment: DeploymentDTO) {
  return failures.get(deployment.error_message ?? "") ?? "The log says why."
}

// `end` is the server step that finishes the step on screen.
const stepsOnScreen = [
  { label: "Get code", records: ["clone", "checkout"], end: "clone" },
  { label: "Build", records: ["disk_check", "railpack_build"], end: "railpack_build" },
  { label: "Start", records: ["container_start"], end: "container_start" },
  { label: "Health check", records: ["health_check"], end: "health_check" },
  { label: "Go live", records: ["platform_domain", "cutover"], end: "cutover" },
]

/**
 * The five steps of a deploy that is running. The server saves a step only when
 * it ends, so the running step is the first one without a result.
 */
export function runningSteps(deployment: DeploymentDTO, records: readonly DeploymentStepDTO[]): Step[] {
  const ended = (step: string) => records.some((record) => record.step === step && record.status !== "failed")
  const current = stepsOnScreen.reduce((next, { end }, index) => ended(end) ? index + 1 : next, 0)

  return stepsOnScreen.map(({ label, records: names }, index) => {
    const time = records.filter((record) => names.includes(record.step)).reduce((sum, record) => sum + record.duration_ms, 0)
    if (index < current) return { label, state: "done", time: time ? elapsedTime(time) : undefined }
    return { label, state: index === current && deployment.status === "BUILDING" ? "running" : "waiting" }
  })
}
