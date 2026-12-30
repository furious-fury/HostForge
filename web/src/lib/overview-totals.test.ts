import { expect, it } from "vitest"

import type { DeploymentDTO } from "@/api"
import { overviewTotals } from "@/lib/overview-totals"
import { type ProjectDetail, recentServices, type ServiceRow } from "@/lib/services"

const now = Date.parse("2026-12-30T12:00:00Z")
const daysAgo = (days: number) => new Date(now - days * 86_400_000).toISOString()
const row = (key: string, more: Partial<ServiceRow> = {}) => ({ key, state: "running", changedAt: daysAgo(30), ...more }) as ServiceRow
const deploy = (status: string, days: number) => ({ status, created_at: daysAgo(days) }) as DeploymentDTO

it("adds up, and counts only the deploys of the last seven days", () => {
  const projects = [{ environments: [{}, {}] }, { environments: [{}] }] as ProjectDetail[]
  const rows = [row("a"), row("b", { state: "down" }), row("c", { state: "stopped" }), row("d", { state: "changing" }), row("e", { instanceID: "i" })]
  expect(overviewTotals(projects, rows, [deploy("SUCCESS", 0), deploy("FAILED", 6.9), deploy("FAILED", 7.1)], now)).toEqual({
    projects: 2, environments: 3, services: 5, apps: 4, databases: 1, running: 2, failed: 1, idle: 2, deploys: 2, deploysAreMore: false, failedDeploys: 1,
  })
})

it("says when the list of deployments is cut off", () => {
  expect(overviewTotals([], [], Array.from({ length: 100 }, () => deploy("SUCCESS", 1)), now).deploysAreMore).toBe(true)
})

it("puts the services that changed last first, by deploy or by settings", () => {
  const rows = [
    row("old"),
    row("deployed", { lastDeployment: deploy("SUCCESS", 1) }),
    row("edited", { changedAt: daysAgo(2), lastDeployment: deploy("SUCCESS", 9) }),
  ]
  expect(recentServices(rows, 2).map(({ key }) => key)).toEqual(["deployed", "edited"])
})
