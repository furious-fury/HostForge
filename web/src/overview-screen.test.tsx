import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, type AppWithFilesDTO, APIError, type AppRuntimeDTO, type DatabaseBackupDTO, type DatabaseInstanceDTO, type DeploymentDTO, type DeploymentStepDTO, type DomainDTO, type ServiceDTO, type ScheduledJobDTO, type SettingsDTO } from "@/api"
import ApplicationsApp from "@/applications-app"
import { ThemeProvider } from "@/theme-provider"
import { ToastProvider } from "@/toast-provider"

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const times = { created_at: minutesAgo(9000), updated_at: minutesAgo(30) }

const application = { id: "shop", name: "Shop", description: "", archived: false, ...times }
const environments = [
  { id: "production", application_id: "shop", name: "Production", slug: "production", kind: "production" as const, ...times },
  { id: "staging", application_id: "shop", name: "Staging", slug: "staging", kind: "staging" as const, ...times },
]
const web = { id: "web", application_id: "shop", service_type: "application", name: "web", ...times } as ServiceDTO
const database = { id: "db", application_id: "shop", service_type: "database", name: "orders-db", ...times } as ServiceDTO
const instance = { id: "db-1", service_id: "db", environment_id: "production", network_alias: "orders-db", internal_port: 5432, desired_state: "running", status: "healthy", ...times } as DatabaseInstanceDTO
const domain = { id: "domain", application_id: "shop", environment_id: "production", service_id: "web", domain_name: "shop.example.com", url: "https://shop.example.com", ssl_status: "ACTIVE", publish_state: "published", ...times } as DomainDTO

const binding = (environmentID: string, active: string, desired: "running" | "stopped" = "running") => ({ service_id: "web", environment_id: environmentID, branch: "main", auto_deploy: true, active_deployment_id: active, desired_state: desired, ...times })
const deployment = (id: string, status: DeploymentDTO["status"], minutes: number, more: Partial<DeploymentDTO> = {}): DeploymentDTO => ({
  id, status, service_id: "web", environment_id: "production", application_name: "Shop", service_name: "web", environment_name: "Production", commit_hash: "a41f0c2", trigger: "manual", created_at: minutesAgo(minutes), updated_at: minutesAgo(minutes), ...more,
})

const job = (more: Partial<ScheduledJobDTO>) => ({ id: "job", name: "Job", service_id: "web", service_name: "web", application_id: "shop", application_name: "Shop", environment_id: "production", environment_name: "Production", enabled: true, failing: true, last_run: { status: "failed", error_code: "scheduled_job_exit_code", exit_code: 3 }, ...more }) as ScheduledJobDTO

type Setup = { deployments?: DeploymentDTO[]; domains?: DomainDTO[]; instances?: DatabaseInstanceDTO[]; backups?: DatabaseBackupDTO[]; files?: AppWithFilesDTO[]; jobs?: ScheduledJobDTO[]; stopped?: boolean; freeGB?: number; caddy?: string; runtime?: AppRuntimeDTO }

function mockServer({ deployments = [deployment("live", "SUCCESS", 120, { is_active: true })], domains = [domain], instances = [instance], backups = [], files = [], jobs = [], stopped = false, freeGB = 30, caddy = "READY", runtime }: Setup = {}) {
  const gibibyte = 1024 ** 3
  const sample = { at: minutesAgo(0), cpu_pct: 18, mem: { used_bytes: 1, total_bytes: 2, used_pct: 46 }, net: [], disks: [{ mount: "/", used_bytes: (50 - freeGB) * gibibyte, total_bytes: 50 * gibibyte, used_pct: 40 }], uptime_seconds: 1, rates_ready: true }
  const production = binding("production", "live", stopped ? "stopped" : "running")
  vi.spyOn(api, "applications").mockResolvedValue({ applications: [application, { ...application, id: "old", archived: true }] })
  vi.spyOn(api, "application").mockResolvedValue({ application, environments, services: [web, database], service_bindings: { web: [production, binding("staging", "")] }, database_instances: { db: instances } })
  vi.spyOn(api, "service").mockResolvedValue({ service: web, bindings: [], environment_states: [{ ...production, public_url: domain.url, domains, current_container: { id: "c", docker_container_id: "c", internal_port: 3000, host_port: 1, status: "RUNNING", updated_at: "", runtime } }] })
  vi.spyOn(api, "deployments").mockResolvedValue({ deployments, next_cursor: "" })
  vi.spyOn(api, "deploymentSteps").mockResolvedValue({ deployment_id: "new", steps: [{ step: "clone", status: "ok", duration_ms: 4000 }, { step: "disk_check", status: "ok", duration_ms: 5 }] as DeploymentStepDTO[] })
  vi.spyOn(api, "databaseBackups").mockResolvedValue({ backups })
  vi.spyOn(api, "fileBackups").mockResolvedValue({ apps: files, deleted: [] })
  vi.spyOn(api, "scheduledJobs").mockResolvedValue({ jobs })
  vi.spyOn(api, "hostSnapshot").mockResolvedValue({ supported: true, sample })
  vi.spyOn(api, "hostHistory").mockResolvedValue({ supported: true, samples: [sample, sample] })
  vi.spyOn(api, "systemStatus").mockResolvedValue({ version: "v1", checks: [{ id: "caddy", label: "Caddy (HTTPS)", status: caddy }] })
  vi.spyOn(api, "settings").mockResolvedValue({ dns: { server_ipv4: "", detected_ipv4: "203.0.113.7" } } as SettingsDTO)
  vi.spyOn(api, "access").mockResolvedValue({ name: "", password_set_at: "2026-12-30T10:00:00Z", account: null, sessions: [] })
  vi.spyOn(api, "onboarding").mockResolvedValue({ onboarding: { finished: true } as Awaited<ReturnType<typeof api.onboarding>>["onboarding"] })
}

function Address() {
  const { pathname, hash } = useLocation()
  return <output data-testid="address">{pathname + hash}</output>
}

function renderOverview() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<MemoryRouter><QueryClientProvider client={client}><ThemeProvider><ToastProvider><ApplicationsApp /><Address /></ToastProvider></ThemeProvider></QueryClientProvider></MemoryRouter>)
  return screen.findByRole("table", { name: "Recent services" })
}

const totals = () => within(screen.getByRole("region", { name: "Status" })).getAllByRole("listitem").map((item) => item.textContent)

beforeEach(() => mockServer())
afterEach(() => { vi.restoreAllMocks(); window.localStorage.clear() })

describe("Overview", () => {
  it("lists each service in each environment, and hides problems when there are none", async () => {
    const table = await renderOverview()
    const rows = within(table).getAllByRole("row").slice(1).map((row) => row.textContent)

    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatch(/Shop \/ web.*Production.*Running.*Live.*shop\.example\.com/)
    expect(rows[1]).toMatch(/Shop \/ web.*Staging.*Not deployed.*None yet/)
    expect(rows[2]).toMatch(/Shop \/ orders-db.*Production.*Running.*orders-db:5432/)
    expect(totals()).toEqual(["2 running", "0 failed", "1 idle"])
    expect(screen.getByRole("region", { name: "Services" })).toHaveTextContent("2 apps, 1 database")
    expect(await screen.findByRole("img", { name: /^CPU use since/ })).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(await screen.findByText("203.0.113.7")).toBeInTheDocument()
    expect(api.application).toHaveBeenCalledTimes(1)
  })

  it("shows no totals while a part is missing, because they would be wrong", async () => {
    vi.mocked(api.service).mockRejectedValue(new Error("down"))
    await renderOverview()
    expect(totals()).toEqual(["– running", "– failed", "– idle"])
  })

  it("greets you by name", async () => {
    vi.mocked(api.access).mockResolvedValue({ name: "Fury", password_set_at: null, account: { login: "octo", name: "", linked_at: "" }, sessions: [] })
    await renderOverview()
    expect(await screen.findByRole("heading", { level: 1, name: "Welcome back, Fury" })).toBeInTheDocument()
    expect(screen.queryByText("New: a better sign-in")).not.toBeInTheDocument()
  })

  it("tells a server that still uses the admin secret about the new sign-in, once", async () => {
    vi.mocked(api.access).mockResolvedValue({ name: "", password_set_at: null, account: null, sessions: [] })
    const user = userEvent.setup()
    await renderOverview()
    expect(await screen.findByRole("link", { name: "Set it up" })).toHaveAttribute("href", "/settings/access")
    await user.click(screen.getByRole("button", { name: "Not now" }))
    expect(screen.queryByText("New: a better sign-in")).not.toBeInTheDocument()
    expect(window.localStorage.getItem("hostforge-sign-in-later")).toBe("1")
  })

  it("charts CPU, memory or disk, and an idle server does not look like no data", async () => {
    const user = userEvent.setup()
    const at = (seconds: number) => ({ at: new Date(Date.now() - seconds * 1000).toISOString(), cpu_pct: 0.03, mem: { used_bytes: 1, total_bytes: 2, used_pct: 46 }, net: [], disks: [{ mount: "/", used_bytes: 1, total_bytes: 50 * 1024 ** 3, used_pct: 7 }], uptime_seconds: 1, rates_ready: true })
    vi.spyOn(api, "hostSnapshot").mockResolvedValue({ supported: true, sample: at(0) })
    vi.spyOn(api, "hostHistory").mockResolvedValue({ supported: true, samples: [at(10), at(5), at(0)] })
    await renderOverview()

    const cpu = await screen.findByRole("img", { name: /^CPU use since .* The highest was <1%/ })
    expect(within(cpu).getAllByTitle(/: 0.03%$/)).toHaveLength(3)
    for (const column of within(cpu).getAllByTitle(/%$/)) expect((column.firstElementChild as HTMLElement).style.height).toBe("11px")
    // The columns that wait for data are there from the start.
    expect(within(cpu).getAllByTitle(/: no data$/)).toHaveLength(57)
    expect(screen.getByRole("button", { name: /^CPU\s*<1%/ })).toHaveAttribute("aria-pressed", "true")

    await user.click(screen.getByRole("button", { name: /^Memory/ }))
    expect(screen.getByRole("img", { name: /^Memory use since .* The highest was 46%/ })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /^Disk/ }))
    expect(screen.getByRole("img", { name: /^Disk use since .* The highest was 7%/ })).toBeInTheDocument()
  })

  it("puts every problem on top, each with a button that helps", async () => {
    mockServer({
      deployments: [deployment("bad", "FAILED", 12, { error_message: "health_check_failed" }), deployment("live", "SUCCESS", 120, { is_active: true })],
      domains: [{ ...domain, ssl_status: "ERROR", last_cert_message: "DNS does not point here" }],
      instances: [{ ...instance, status: "unhealthy", health_message: "connection_refused" }],
      backups: [{ id: "b2", status: "failed", created_at: minutesAgo(60) }, { id: "b1", status: "success", created_at: minutesAgo(1500) }] as DatabaseBackupDTO[],
      files: [{ service_id: "web", service_name: "web", application_id: "shop", application_name: "Shop", environment_id: "production", environment_name: "Production", folders: [], last_backup: { status: "failed", created_at: minutesAgo(30) } }],
      jobs: [job({ id: "cleanup", name: "Cleanup" }), job({ id: "off", enabled: false }), job({ id: "fine", failing: false })],
      freeGB: 6,
      caddy: "DOWN",
    })
    await renderOverview()
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(8))
    const alerts = screen.getAllByRole("alert")

    expect(alerts[0]).toHaveTextContent("did not answer on its health path. The previous version is still running.")
    expect(within(alerts[0]).getByRole("link", { name: "See what failed" })).toHaveAttribute("href", "/deployments/bad")
    expect(alerts[1]).toHaveTextContent("orders-db: not healthy")
    expect(alerts[1]).toHaveTextContent("connection refused")
    expect(within(alerts[1]).getByRole("button", { name: "Restart" })).toBeInTheDocument()
    expect(within(alerts[2]).getByRole("link", { name: "Check domain" })).toHaveAttribute("href", "/projects/shop/production/web/domains")
    expect(alerts[3]).toHaveTextContent("The last good backup is from 1d ago.")
    expect(within(alerts[3]).getByRole("link", { name: "See backups" })).toHaveAttribute("href", "/projects/shop/production/db/backups")
    expect(alerts[4]).toHaveTextContent("web: last file backup failed")
    expect(within(alerts[4]).getByRole("link", { name: "See backups" })).toHaveAttribute("href", "/projects/shop/production/web/backups")
    expect(alerts[5]).toHaveTextContent('Shop / web: the job "Cleanup" fails')
    expect(alerts[5]).toHaveTextContent("Production. The command ended with exit code 3.")
    expect(within(alerts[5]).getByRole("link", { name: "See the job" })).toHaveAttribute("href", "/projects/shop/production/web/jobs/cleanup")
    expect(alerts[6]).toHaveTextContent("6.0 GB of 50 GB is free")
    expect(alerts[7]).toHaveTextContent("Caddy (HTTPS): server check failed")
  })

  it.each([
    { runtime: { state: "crashing", restarts: 3, exit_code: 2 }, title: "web: crashing", detail: "It ended with exit code 2. Docker started it again 3 times." },
    { runtime: { state: "crashing", restarts: 1, exit_code: 137, out_of_memory: true }, title: "web: crashing", detail: "It ran out of memory. Docker started it again once." },
    { runtime: { state: "stopped", restarts: 0 }, title: "web: not running", detail: "It should run, but it does not." },
  ] as const)("shows an app that Docker calls $runtime.state, with a restart", async ({ runtime, title, detail }) => {
    mockServer({ runtime })
    await renderOverview()
    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent(title)
    expect(alert).toHaveTextContent(detail)
    expect(within(alert).getByRole("button", { name: "Restart" })).toBeInTheDocument()
    expect(totals()).toEqual(["1 running", "1 failed", "1 idle"])
  })

  it("sends you to the service when the container is gone, because a restart cannot work", async () => {
    mockServer({ runtime: { state: "missing", restarts: 0 } })
    await renderOverview()
    expect(within(screen.getByRole("alert")).getByRole("link", { name: "Open service" })).toHaveAttribute("href", "/projects/shop/production/web")
    expect(screen.queryByRole("button", { name: "Restart web, Production" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Deploy web, Production" })).toBeEnabled()
  })

  it("does not call an app you stopped a problem", async () => {
    mockServer({ stopped: true, runtime: { state: "stopped", restarts: 0 } })
    await renderOverview()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("drops a failed deploy once a newer one succeeds", async () => {
    mockServer({ deployments: [deployment("bad", "FAILED", 60), deployment("live", "SUCCESS", 5, { is_active: true })] })
    await renderOverview()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("shows a running deploy with its steps and counts it in the menu", async () => {
    mockServer({ deployments: [deployment("new", "BUILDING", 1)] })
    await renderOverview()

    expect(await screen.findByText("Step 2 of 5")).toBeInTheDocument()
    expect(screen.getByText("Build").closest("li")).toHaveAttribute("aria-current", "step")
    expect(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: /Deployments\s*1\s*running/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Deploy web, Production" })).toBeDisabled()
  })

  it("asks before a restart and says why it failed", async () => {
    const user = userEvent.setup()
    const restart = vi.spyOn(api, "restartService").mockRejectedValue(new APIError(502, "restart_container_failed"))
    await renderOverview()
    await user.click(screen.getByRole("button", { name: "Restart web, Production" }))
    expect(restart).not.toHaveBeenCalled()
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Restart" }))

    expect(restart).toHaveBeenCalledWith("web", "production")
    expect(await screen.findByText(/Could not restart web, Production. The server said: restart container failed./)).toBeInTheDocument()
  })

  it("explains that an app cannot start during a restore of its database", async () => {
    mockServer({ stopped: true })
    vi.spyOn(api, "restartService").mockRejectedValue(new APIError(409, "service_database_restore_runs"))
    await renderOverview()
    await userEvent.setup().click(screen.getByRole("button", { name: "Start web, Production" }))
    expect(await screen.findByText(/Could not start web, Production. A restore replaces the data of its database now./)).toBeInTheDocument()
  })

  it("starts a stopped service at once", async () => {
    mockServer({ stopped: true })
    const user = userEvent.setup()
    const restart = vi.spyOn(api, "restartService").mockResolvedValue({ status: "running", deployment_id: "live", container_id: "c" })
    await renderOverview()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Start web, Production" }))

    expect(restart).toHaveBeenCalledWith("web", "production")
    expect(await screen.findByText("web, Production: start done.")).toBeInTheDocument()
  })

  it("says so when services cannot load, and tries again", async () => {
    const user = userEvent.setup()
    vi.spyOn(api, "applications").mockRejectedValueOnce(new Error("down"))
    const table = renderOverview()
    expect(await screen.findByText("Could not load your services.")).toBeInTheDocument()
    expect(screen.queryByText(/Nothing runs here yet/)).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await table).toBeInTheDocument()
  })
})

describe("search", () => {
  it("opens with Ctrl K and goes to a service", async () => {
    const user = userEvent.setup()
    await renderOverview()
    await user.keyboard("{Control>}k{/Control}")
    await user.type(screen.getByPlaceholderText("Find a page, service or action"), "orders")
    expect(await screen.findByRole("option", { name: /orders-db.*Shop, database/ })).toBeInTheDocument()
    await user.keyboard("{Enter}")

    await waitFor(() => expect(screen.getByTestId("address")).toHaveTextContent("/projects/shop/services/db"))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("offers actions only after typing, so Enter cannot deploy by accident", async () => {
    const user = userEvent.setup()
    const deploy = vi.spyOn(api, "deploy").mockResolvedValue({ deployment: deployment("fresh", "QUEUED", 0) })
    await renderOverview()
    await user.click(screen.getByRole("button", { name: /Find anything/ }))
    expect(screen.queryByRole("option", { name: /^Deploy web/ })).not.toBeInTheDocument()

    await user.type(screen.getByPlaceholderText("Find a page, service or action"), "deploy web prod")
    await user.click(screen.getByRole("option", { name: /Deploy web.*Shop, Production/ }))
    expect(deploy).toHaveBeenCalledWith("web", "production")
    await waitFor(() => expect(screen.getByTestId("address")).toHaveTextContent("/projects/shop/production/web/deployments/fresh"))
  })

  it("finds settings by what is in them, and says when nothing matches", async () => {
    const user = userEvent.setup()
    await renderOverview()
    await user.keyboard("{Control>}k{/Control}")
    const field = screen.getByPlaceholderText("Find a page, service or action")
    await user.type(field, "github")
    expect(screen.getByRole("option", { name: /^Settings/ })).toBeInTheDocument()
    await user.clear(field)
    await user.type(field, "zzz")
    expect(screen.getByText(/Nothing matches “zzz”/)).toBeInTheDocument()
  })
})
