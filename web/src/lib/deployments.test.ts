import { describe, expect, it } from "vitest"

import type { DeploymentDTO, DeploymentStepDTO } from "@/api"
import { deploymentSteps, errorExcerpt, failureTitle, logLines } from "@/lib/deployments"

const deployment = (status: DeploymentDTO["status"], error = "") => ({ status, error_message: error }) as DeploymentDTO
const record = (step: string, status = "ok") => ({ step, status, duration_ms: 1000 }) as DeploymentStepDTO
const states = (status: DeploymentDTO["status"], records: DeploymentStepDTO[]) => deploymentSteps(deployment(status), records).map(({ state }) => state)

describe("the steps", () => {
  it("marks each step of a deploy that runs, worked, failed or was cancelled", () => {
    expect(states("QUEUED", [])).toEqual(["waiting", "waiting", "waiting", "waiting", "waiting"])
    expect(states("BUILDING", [record("clone")])).toEqual(["done", "running", "waiting", "waiting", "waiting"])
    // The server does not save the last step.
    expect(states("SUCCESS", [record("clone"), record("railpack_build"), record("container_start"), record("health_check")])).toEqual(["done", "done", "done", "done", "done"])
    // The disk check comes before the code is there.
    expect(states("FAILED", [record("disk_check", "failed"), record("deploy_total", "failed")])).toEqual(["done", "failed", "skipped", "skipped", "skipped"])
    expect(states("CANCELLED", [record("clone"), record("railpack_build", "cancelled")])).toEqual(["done", "skipped", "skipped", "skipped", "skipped"])
  })

  it("names the step that failed, and only when it is known", () => {
    expect(failureTitle(deployment("FAILED", "health_check_failed"), [record("clone"), record("railpack_build"), record("container_start"), record("health_check", "failed")])).toBe("Health check failed")
    expect(failureTitle(deployment("FAILED", "git_auth_prepare_failed"), [])).toBe("Get code failed")
    expect(failureTitle(deployment("FAILED", "interrupted"), [record("deploy_total", "failed")])).toBe("Deploy failed")
  })

  it("has a step for the command only when the deploy runs one", () => {
    const withCommand = (status: DeploymentDTO["status"], error = "") => ({ ...deployment(status, error), pre_deploy_command: "npm run migrate" })
    const labels = (item: DeploymentDTO, records: DeploymentStepDTO[]) => deploymentSteps(item, records).map(({ label, state }) => `${label} ${state}`)
    const built = [record("clone"), record("railpack_build")]
    expect(labels(deployment("BUILDING"), built)).toEqual(["Get code done", "Build done", "Start running", "Health check waiting", "Go live waiting"])
    expect(labels(withCommand("BUILDING"), built)).toEqual(["Get code done", "Build done", "Command running", "Start waiting", "Health check waiting", "Go live waiting"])

    const failed = [...built, record("pre_deploy", "failed")]
    expect(labels(withCommand("FAILED", "pre_deploy_failed"), failed).slice(1, 4)).toEqual(["Build done", "Command failed", "Start skipped"])
    expect(failureTitle(withCommand("FAILED", "pre_deploy_failed"), failed)).toBe("Command failed")
    // The storage was not ready, so the command never ran.
    expect(labels(withCommand("FAILED", "app_storage_failed"), [...built, record("container_start", "failed")]).slice(1, 4)).toEqual(["Build done", "Command skipped", "Start failed"])
  })
})

describe("the log", () => {
  it("marks lines with an error, and not lines that count none", () => {
    const lines = logLines("npm ERR! code 1\nFAILED\n0 errors, 0 failed\nterror.tsx\n")
    expect(lines.map(({ error }) => error)).toEqual([true, true, false, false])
    expect(logLines("")).toEqual([])
  })

  it("starts the excerpt just before the first error near the end", () => {
    const lines = logLines([...Array.from({ length: 50 }, (_, index) => `line ${index}`), "syntax error", ...Array.from({ length: 20 }, (_, index) => `after ${index}`)].join("\n"))
    const excerpt = errorExcerpt(lines).map(({ text }) => text)
    expect(excerpt).toHaveLength(12)
    expect(excerpt.slice(0, 3)).toEqual(["line 48", "line 49", "syntax error"])
    expect(errorExcerpt(logLines("one\n\ntwo")).map(({ text }) => text)).toEqual(["one", "two"])
  })
})
