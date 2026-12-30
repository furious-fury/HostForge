import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { api, APIError, type HostSampleDTO, type ListedDatabaseDTO, type SettingsDTO, type SystemStatusDTO } from "@/api"
import { HealthScreen } from "@/health-screen"
import { gibibyte } from "@/lib/format"
import { ToastProvider } from "@/toast-provider"

const good: SystemStatusDTO = { version: "v1.2.3", checks: [{ id: "docker", label: "Docker daemon", status: "RUNNING" }, { id: "caddy", label: "Caddy (HTTPS)", status: "READY" }, { id: "webhooks", label: "Webhook route", status: "READY" }] }

const settings = {
  build: { commit: "abc1234", os: "linux", arch: "amd64", go_version: "go1.25", uptime_seconds: 273_600 },
  caddy: { root_config: "/etc/caddy/Caddyfile" },
  paths: { data_dir: "/home/ada/hostforge", db_size_bytes: 3 * 1024 ** 2, logs_dir_size_bytes: 2048 },
  dns: { server_ipv4: "203.0.113.9" }, platform: { domain: "secret-shop.com" },
} as SettingsDTO

const sample = (freeGB: number): HostSampleDTO => ({ at: "", cpu_pct: 12, per_core_pct: [1, 2], mem: { used_bytes: gibibyte, total_bytes: 4 * gibibyte, used_pct: 25 }, net: [], disks: [{ mount: "/", used_bytes: 30 * gibibyte, total_bytes: 50 * gibibyte, avail_bytes: freeGB * gibibyte, used_pct: 60 }], uptime_seconds: 1, rates_ready: true })

function show() {
  render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><HealthScreen /></ToastProvider></QueryClientProvider></MemoryRouter>)
  return userEvent.setup()
}

const check = async (name: RegExp) => within((await screen.findByText(name, { selector: "p" })).closest("li")!)

beforeEach(() => {
  vi.spyOn(api, "systemStatus").mockResolvedValue(good)
  vi.spyOn(api, "settings").mockResolvedValue(settings)
  vi.spyOn(api, "hostSnapshot").mockResolvedValue({ supported: true, sample: sample(18) })
  vi.spyOn(api, "databases").mockResolvedValue({ databases: [{ storage_used_bytes: gibibyte }, { storage_used_bytes: gibibyte }] as ListedDatabaseDTO[] })
})
afterEach(() => vi.restoreAllMocks())

it("says that all is fine, and what uses the disk", async () => {
  show()
  expect(await screen.findByText("all fine")).toBeInTheDocument()
  expect((await check(/^Docker/)).getByText("Works")).toBeInTheDocument()
  expect(await screen.findByText("18 GB of 50 GB")).toBeInTheDocument()
  expect(await screen.findByRole("link", { name: "2.0 GB" })).toHaveAttribute("href", "/databases")
  expect(screen.queryByRole("alert")).not.toBeInTheDocument()
})

it("does not count a check that this server does not use as a problem", async () => {
  vi.mocked(api.systemStatus).mockResolvedValue({ ...good, checks: [good.checks[0], { ...good.checks[1], status: "SKIPPED" }] })
  show()
  expect((await check(/^Caddy/)).getByText("Not used")).toBeInTheDocument()
  expect(screen.getByText("all fine")).toBeInTheDocument()
})

it("gives the fix for a broken check, and checks again on request", async () => {
  vi.mocked(api.systemStatus).mockResolvedValue({ ...good, checks: [{ ...good.checks[0], status: "DOWN", error_code: "docker_unreachable" }, ...good.checks.slice(1)] })
  const again = vi.spyOn(api, "settingsAction").mockResolvedValue(good)
  const user = show()
  expect((await check(/^Docker/)).getByText("sudo systemctl start docker")).toBeInTheDocument()
  expect(screen.getByText("1 of 3 failed")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Check again" }))
  expect(again).toHaveBeenCalledWith("refresh-status")
  expect(await screen.findByText("all fine")).toBeInTheDocument()
})

it("shows the mistake that Caddy found, and what a sync did", async () => {
  const run = vi.spyOn(api, "settingsAction").mockRejectedValueOnce(new APIError(422, "caddy_validation_failed", "Caddyfile:12: unknown directive")).mockResolvedValueOnce({ routes: 3, skipped: false }).mockResolvedValueOnce({ routes: 1, skipped: true })
  const user = show()
  const button = (name: string) => screen.getByRole("button", { name })
  await vi.waitFor(() => expect(button("Check routes")).toBeEnabled())
  await user.click(button("Check routes"))
  expect(await screen.findByText("Caddyfile:12: unknown directive")).toBeInTheDocument()
  await user.click(button("Sync routes"))
  expect(run).toHaveBeenLastCalledWith("caddy-sync")
  expect(await screen.findByText("Done. HostForge wrote 3 routes.")).toBeInTheDocument()
  expect(screen.queryByText(/unknown directive/)).not.toBeInTheDocument()
  await user.click(button("Sync routes"))
  expect(await screen.findByText("Nothing to change. The 1 route is up to date.")).toBeInTheDocument()
})

it("warns before a full disk stops a build", async () => {
  // Linux keeps some space for itself: 20 GB is not used here, but only 6 GB is free.
  vi.mocked(api.hostSnapshot).mockResolvedValue({ supported: true, sample: sample(6) })
  show()
  expect(await screen.findByText("The disk is almost full")).toBeInTheDocument()
})

it("makes a report without names, addresses or folders", async () => {
  show()
  const report = (await screen.findByText(/HostForge v1.2.3 \(abc1234\)/)).textContent!
  for (const line of ["System: linux/amd64, go1.25", "HostForge up: 3 days, 4 hours", "Check caddy: READY", "CPU: 12% of 2 cores", "Disk: 18 GB free of 50 GB"]) expect(report).toContain(line)
  expect(report).not.toMatch(/ada|caddyfile|203\.0|secret-shop/i)
})
