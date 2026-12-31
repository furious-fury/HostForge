import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, APIError, type DeploymentDTO, type DeploymentFilter, type DeploymentStepDTO, type ServiceDTO, type ServiceEnvironmentStateDTO, type SettingsDTO } from "@/api"
import ApplicationsApp from "@/applications-app"
import { ThemeProvider } from "@/theme-provider"
import { ToastProvider } from "@/toast-provider"

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const times = { created_at: minutesAgo(9000), updated_at: minutesAgo(30) }
const application = { id: "shop", name: "Shop", description: "", archived: false, ...times }
const environments = (["Production", "Staging"] as const).map((name) => ({ id: name.toLowerCase(), application_id: "shop", name, slug: name.toLowerCase(), kind: name.toLowerCase() as "production" | "staging", ...times }))
const web = { id: "web", application_id: "shop", service_type: "application", name: "web", repo_url: "https://github.com/acme/shop.git", stack_label: "Go", internal_port: 3000, health_check_path: "/up", root_directory: "", ...times } as ServiceDTO
const database = { ...web, id: "db", service_type: "database", name: "orders-db" } as ServiceDTO

const deployment = (id: string, status: DeploymentDTO["status"], minutes: number, more: Partial<DeploymentDTO> = {}): DeploymentDTO => ({
  id, status, service_id: "web", environment_id: "production", application_id: "shop", application_name: "Shop", service_name: "web", environment_name: "Production",
  commit_hash: `${id}0123456789`, commit_message: `Change of ${id}`, branch: "main", trigger: "webhook", created_at: minutesAgo(minutes), updated_at: minutesAgo(minutes - 1), ...more,
})
const live = deployment("live", "SUCCESS", 120, { is_active: true, public_url: "https://shop.example.com" })
const old = deployment("old", "SUCCESS", 500)

type Setup = { container?: object; deployments?: DeploymentDTO[]; steps?: Array<Partial<DeploymentStepDTO>>; log?: string; state?: Partial<ServiceEnvironmentStateDTO>; stagingBranch?: string }

function mockServer({ deployments = [live, old], steps = [], log = "", state = {}, stagingBranch = "", container: more = {} }: Setup = {}) {
  const binding = (environmentID: string, branch: string, active: string) => ({ service_id: "web", environment_id: environmentID, branch, auto_deploy: true, active_deployment_id: active, desired_state: "running" as const, ...times })
  const production = { ...binding("production", "main", "live"), ...state }
  const bindings = [production, binding("staging", stagingBranch, "")]
  const container = { id: "c", docker_container_id: "c", internal_port: 3000, host_port: 1, status: "RUNNING", updated_at: "", runtime: { state: "running" as const, restarts: 0 }, ...more }

  vi.spyOn(api, "applications").mockResolvedValue({ applications: [application] })
  vi.spyOn(api, "application").mockResolvedValue({ application, environments, services: [web, database], service_bindings: { web: bindings }, database_instances: {} })
  vi.spyOn(api, "service").mockImplementation(async (id) => id === "db"
    ? { service: database, bindings: [], environment_states: [] }
    : { service: web, bindings, environment_states: [{ public_url: "https://shop.example.com", public_url_status: "ready", active_deployment: production.active_deployment_id ? live : undefined, current_container: container, ...production }] })
  vi.spyOn(api, "deployments").mockImplementation(async (filter: DeploymentFilter = {}) => ({
    deployments: deployments.filter((item) => (!filter.serviceID || item.service_id === filter.serviceID) && (!filter.environmentID || item.environment_id === filter.environmentID) && (!filter.status || item.status === filter.status)),
    next_cursor: filter.cursor || filter.status ? "" : "more",
  }))
  vi.spyOn(api, "deployment").mockImplementation(async (id) => {
    const found = deployments.find((item) => item.id === id)
    if (!found) throw new APIError(404, "deployment_not_found")
    return { deployment: found }
  })
  vi.spyOn(api, "deploymentSteps").mockResolvedValue({ deployment_id: "", steps: steps as DeploymentStepDTO[] })
  vi.spyOn(api, "deploymentLogs").mockResolvedValue({ eof: log.length, text: log })
  vi.spyOn(api, "serviceMetrics").mockResolvedValue({ supported: true, samples: [{ id: 1, service_id: "web", environment_id: "production", cpu_percent: 130, memory_bytes: 142 * 1024 ** 2, network_rx_bytes: 0, network_tx_bytes: 0, sampled_at: minutesAgo(0) }] })
  vi.spyOn(api, "hostSnapshot").mockResolvedValue({ supported: false })
  vi.spyOn(api, "systemStatus").mockResolvedValue({ version: "v1", checks: [] })
  vi.spyOn(api, "settings").mockResolvedValue({ dns: { server_ipv4: "203.0.113.7" } } as SettingsDTO)
}

class LogSocket {
  static last?: LogSocket
  onopen?: () => void
  onmessage?: (event: { data: string }) => void
  onclose?: () => void
  constructor(readonly url: string) { LogSocket.last = this }
  close() {}
  send(message: object) { act(() => this.onmessage?.({ data: JSON.stringify(message) })) }
}

function Address() {
  const { pathname, search, hash } = useLocation()
  return <output data-testid="address">{pathname + search + hash}</output>
}

function open(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<MemoryRouter initialEntries={[path]}><QueryClientProvider client={client}><ThemeProvider><ToastProvider><ApplicationsApp /><Address /></ToastProvider></ThemeProvider></QueryClientProvider></MemoryRouter>)
}
const address = () => screen.getByTestId("address").textContent
const heading = (name: string | RegExp) => screen.findByRole("heading", { level: 1, name })

const servicePage = "/projects/shop/production/web"
const ok = (step: string, duration = 4000) => ({ step, status: "ok", duration_ms: duration })

beforeEach(() => {
  mockServer()
  vi.stubGlobal("WebSocket", LogSocket)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("old addresses", () => {
  it.each([
    ["/deployments/live", `${servicePage}/deployments/live`],
    ["/deployments/live#log", `${servicePage}/deployments/live#log`],
    ["/projects/shop/services/web/deployments/live", `${servicePage}/deployments/live`],
    ["/projects/shop/services/web", servicePage],
    ["/projects/shop/services/web?environment=Staging", "/projects/shop/staging/web"],
    ["/projects/shop/services/web/deployments", `${servicePage}/deployments`],
    ["/projects/shop/services/web/logs?environment=Production", `${servicePage}/logs`],
    ["/projects/shop/services/web/metrics?environment=Staging", "/projects/shop/staging/web/metrics"],
    ["/projects/shop/services/web/environment?environment=Production", `${servicePage}/variables`],
    ["/projects/shop/services/web/domains", `${servicePage}/domains`],
    ["/projects/shop/services/web/settings?environment=Staging", "/projects/shop/staging/web/settings"],
    ["/projects/shop/deployments", "/deployments?project=shop"],
    ["/projects/shop/services/db", "/projects/shop/production/db"],
    ["/projects/shop/services/db#backups", "/projects/shop/production/db/backups"],
    ["/projects/shop/services/db/settings?environment=Staging", "/projects/shop/staging/db/settings"],
    ["/projects/shop/production/db/logs", "/projects/shop/production/db"],
  ])("%s opens %s", async (from, to) => {
    open(from)
    await waitFor(() => expect(address()).toBe(to))
  })
})

describe("service", () => {
  it("shows what runs now, the last deploy, the address and the latest changes", async () => {
    open(servicePage)
    await heading("web")
    expect(screen.getByText("Running")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "live012 on main" })).toHaveAttribute("href", `${servicePage}/deployments/live`)
    expect(screen.getByRole("link", { name: /shop\.example\.com/ })).toHaveAttribute("href", "https://shop.example.com")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()

    const rows = within(screen.getByRole("table", { name: "Latest deployments" })).getAllByRole("row").slice(1)
    expect(rows[0]).toHaveTextContent(/Change of live.*Live.*2h ago.*Deploy again/)
    expect(rows[1]).toHaveTextContent(/Change of old.*Deployed.*8h ago.*Roll back/)
    expect(screen.getByRole("link", { name: "acme/shop" })).toBeInTheDocument()
    expect(screen.getByText("On every push")).toBeInTheDocument()
    // One core is 100%, so an app can use more.
    expect(await screen.findByText("130%")).toBeInTheDocument()
    expect(screen.getByText("142 MB")).toBeInTheDocument()
  })

  it("links the other tabs to the same environment", async () => {
    open(servicePage)
    const tabs = await screen.findByRole("navigation", { name: "Service navigation" })
    expect(within(tabs).getByRole("link", { name: "Logs" })).toHaveAttribute("href", `${servicePage}/logs`)
    expect(within(tabs).getByRole("link", { name: "Variables" })).toHaveAttribute("href", "/projects/shop/production/web/variables")
    expect(within(screen.getByRole("navigation", { name: "Environment" })).getByRole("link", { name: "Staging" })).toHaveAttribute("href", "/projects/shop/staging/web")
  })

  it("puts a failed deploy on top, and says that the old version still runs", async () => {
    mockServer({ deployments: [deployment("bad", "FAILED", 3, { error_message: "run_container_failed" }), live] })
    open(servicePage)
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("The app did not start. The previous version is still running.")
    expect(within(alert).getByRole("link", { name: "See what failed" })).toHaveAttribute("href", `${servicePage}/deployments/bad`)
  })

  it("does not call a crashing app running", async () => {
    mockServer({ state: { current_container: { id: "c", docker_container_id: "c", internal_port: 3000, host_port: 1, status: "RUNNING", updated_at: "", runtime: { state: "crashing", restarts: 2 } } } })
    open(servicePage)
    expect(await screen.findByText("Crashing")).toBeInTheDocument()
    expect(screen.queryByText("Running")).not.toBeInTheDocument()
    expect(within(screen.getByRole("alert")).getByRole("button", { name: "Restart" })).toBeInTheDocument()
    expect(screen.getByText("The app does not run, so it uses nothing.")).toBeInTheDocument()
  })

  it.each([
    [{ public_url: "http://web.203-0-113-7.sslip.io" }, "The address has no HTTPS yet", "Use your own domain", "/settings/address"],
    [{ public_url: undefined, public_url_status: "platform_domain_required" }, "does not know this server's public IP address", "Set up an address", "/settings/address"],
    [{ public_url: undefined, public_url_status: undefined }, "No public address", "Add a domain", `${servicePage}/domains`],
  ] as const)("says what to do about the address %o", async (state, text, button, href) => {
    mockServer({ state })
    open(servicePage)
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(text)
    expect(within(alert).getByRole("link", { name: button })).toHaveAttribute("href", href)
  })

  it("shows each part of an app, and names the one that is down", async () => {
    const runtime = { state: "crashing" as const, restarts: 2, exit_code: 3 }
    mockServer({ container: { runtime, part_down: "worker", parts: [{ name: "web", public: true, status: "RUNNING", runtime: { state: "running", restarts: 0 } }, { name: "migrate", public: false, status: "FINISHED" }, { name: "worker", public: false, status: "RUNNING", runtime }] } })
    open(servicePage)
    const tray = await screen.findByRole("region", { name: "Parts" })
    expect(tray).toHaveTextContent("1 of 2 running")
    const [, web, migrate, worker] = within(tray).getAllByRole("row")
    expect(within(web).getByRole("link", { name: /shop\.example\.com/ })).toHaveAttribute("href", "https://shop.example.com")
    expect(migrate).toHaveTextContent(/Private.*Finished/)
    expect(worker).toHaveTextContent(/Private.*Crashing/)
    expect(within(worker).getByRole("link", { name: "Log of worker" })).toHaveAttribute("href", `${servicePage}/logs?part=worker`)
    expect(screen.getByRole("alert")).toHaveTextContent("The part worker does not run. It ended with exit code 3.")
  })

  it("asks for no HTTPS on an address that only opens on this computer", async () => {
    mockServer({ state: { public_url: "http://web-shop.localhost" } })
    open(servicePage)
    expect(await screen.findByText("web-shop.localhost")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("has one Deploy button before the first deploy, and opens the deploy", async () => {
    const user = userEvent.setup()
    mockServer({ stagingBranch: "develop" })
    const deploy = vi.spyOn(api, "deploy").mockResolvedValue({ deployment: deployment("first", "QUEUED", 0, { application_id: undefined, environment_id: "staging" }) })
    open("/projects/shop/staging/web")
    expect(await screen.findByRole("heading", { name: "Not deployed yet" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Deploy" }))
    expect(deploy).toHaveBeenCalledWith("web", "staging")
    await waitFor(() => expect(address()).toBe("/projects/shop/staging/web/deployments/first"))
  })

  it("asks for a branch where the app is not set up", async () => {
    open("/projects/shop/staging/web")
    expect(await screen.findByRole("link", { name: "Choose a branch" })).toHaveAttribute("href", "/projects/shop/staging/web/settings")
    expect(screen.queryByRole("button", { name: "Deploy" })).not.toBeInTheDocument()
  })

  it("asks before it stops the app", async () => {
    const user = userEvent.setup()
    const stop = vi.spyOn(api, "stopService").mockResolvedValue({ status: "stopped", deployment_id: "live", container_id: "c" })
    open(servicePage)
    await user.click(await screen.findByRole("button", { name: "Stop" }))
    expect(stop).not.toHaveBeenCalled()
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Stop" }))
    expect(stop).toHaveBeenCalledWith("web", "production")
    expect(await screen.findByText("web, Production: stopped.")).toBeInTheDocument()
  })

  it("does not show a failed request as an empty page", async () => {
    vi.spyOn(api, "deployments").mockRejectedValue(new APIError(503, "deployments_unavailable"))
    open(servicePage)
    expect(await screen.findByText("Could not load this service.")).toBeInTheDocument()
    expect(screen.queryByText("Not deployed yet")).not.toBeInTheDocument()
  })
})

describe("deployment", () => {
  const page = (id: string) => `${servicePage}/deployments/${id}`

  it("names the step that failed, the error, what still runs and the fix", async () => {
    const log = [...Array.from({ length: 40 }, (_, index) => `line ${index}`), "main.go:7: syntax error", "hostforge: railpack failed: exit code 1"].join("\n")
    mockServer({ deployments: [deployment("bad", "FAILED", 3, { error_message: "railpack_build_failed" }), live], steps: [ok("clone"), { step: "railpack_build", status: "failed", duration_ms: 74_000 }], log })
    open(page("bad"))

    await heading("Build failed")
    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("The build stopped.")
    await waitFor(() => expect(alert).toHaveTextContent("The previous version is still running. HostForge does not try again by itself."))
    expect(within(alert).getByRole("link", { name: "Open the log" })).toHaveAttribute("href", "#log")

    const excerpt = await screen.findByRole("region", { name: "Where it stopped" })
    expect(within(excerpt).getByText("main.go:7: syntax error")).toHaveClass("text-bad")
    expect(within(excerpt).queryByText("line 20")).not.toBeInTheDocument()
    expect(within(screen.getByRole("log")).getByText("line 20")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "bad0123" })).toHaveAttribute("href", "https://github.com/acme/shop/commit/bad0123456789")
  })

  it.each([
    ["health_check_failed", "Check the health path", `${servicePage}/settings`],
    ["clone_failed", "Check GitHub", "/settings/git"],
    ["invalid_root_directory", "Check the root folder", `${servicePage}/settings`],
    ["database_binding_variable_conflict", "Edit variables", `${servicePage}/variables`],
    ["low_disk_space", "See server storage", "/health"],
  ])("offers the fix for %s", async (code, label, href) => {
    mockServer({ deployments: [deployment("bad", "FAILED", 3, { error_message: code }), live] })
    open(page("bad"))
    expect(await screen.findByRole("link", { name: label })).toHaveAttribute("href", href)
    expect(screen.getByRole("button", { name: "Deploy again" })).toBeInTheDocument()
  })

  it("says that a failed command can have changed the database", async () => {
    mockServer({ deployments: [deployment("bad", "FAILED", 3, { error_message: "pre_deploy_failed", pre_deploy_command: "npm run migrate" }), live], steps: [ok("clone"), ok("railpack_build"), { step: "pre_deploy", status: "failed", duration_ms: 2000 }] })
    open(page("bad"))
    await heading("Command failed")
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The previous version is still running. The command can have changed your database before it stopped."))
  })

  it("does not claim that an older version runs when a newer one is live", async () => {
    mockServer({ deployments: [live, deployment("bad", "FAILED", 300)] })
    open(page("bad"))
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("A newer version is live now."))
  })

  it("follows a running deploy, and can cancel it", async () => {
    const user = userEvent.setup()
    const running = deployment("new", "BUILDING", 1)
    mockServer({ deployments: [running, live], steps: [ok("clone")] })
    const cancel = vi.spyOn(api, "cancelDeployment").mockImplementation(async () => {
      Object.assign(running, { status: "CANCELLED" })
      return { status: "cancelled" }
    })
    open(page("new"))

    await heading("Deploying web")
    expect(await screen.findByText("Step 2 of 5")).toBeInTheDocument()
    expect(LogSocket.last?.url).toContain("/api/deployments/new/logs/live")
    act(() => LogSocket.last?.onopen?.())
    expect(screen.getByText("Live", { selector: "[role=status]" })).toBeInTheDocument()
    LogSocket.last?.send({ t: "chunk", d: "go build ./...\n", end: 15 })
    expect(within(screen.getByRole("log")).getByText("go build ./...")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Cancel deploy" }))
    const dialog = screen.getByRole("alertdialog")
    expect(within(dialog).getByRole("button", { name: "Keep going" })).toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Cancel deploy" }))
    expect(cancel).toHaveBeenCalledWith("new")
    await heading("Deploy cancelled")
    // The log does not go away while the saved one loads.
    expect(screen.getByRole("log")).toBeInTheDocument()
  })

  it("says what a waiting deploy waits for", async () => {
    mockServer({ deployments: [deployment("next", "QUEUED", 1), deployment("first", "BUILDING", 2), live] })
    open(page("next"))
    await heading("Waiting to deploy web")
    expect(await screen.findByRole("link", { name: "the deploy before it" })).toHaveAttribute("href", page("first"))
  })

  it("opens the live version, and rolls back to an old one after a question", async () => {
    const user = userEvent.setup()
    const rollback = vi.spyOn(api, "rollback").mockResolvedValue({ deployment: deployment("again", "QUEUED", 0, { application_id: undefined, trigger: "rollback" }) })
    open(page("live"))
    await heading("web is live")
    expect(screen.getByRole("link", { name: "Open" })).toHaveAttribute("href", "https://shop.example.com")
    expect(screen.queryByRole("button", { name: /Roll back/ })).not.toBeInTheDocument()

    await user.click(within(screen.getByRole("navigation", { name: "Service navigation" })).getByRole("link", { name: "Deployments" }))
    await user.click(await screen.findByRole("link", { name: "Change of old" }))
    await heading("An older version of web")
    await user.click(screen.getByRole("button", { name: "Roll back to this version" }))
    expect(rollback).not.toHaveBeenCalled()
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Roll back" }))
    expect(rollback).toHaveBeenCalledWith("old")
    await waitFor(() => expect(address()).toBe(page("again")))
  })

  it("deploys the newest commit when the failed deploy never got the code", async () => {
    const user = userEvent.setup()
    mockServer({ deployments: [deployment("bad", "FAILED", 3, { error_message: "clone_failed", commit_hash: "", commit_message: "" }), live] })
    const deploy = vi.spyOn(api, "deploy").mockRejectedValue(new APIError(500, "failed_to_accept_deployment"))
    open(page("bad"))
    await user.click(await screen.findByRole("button", { name: "Deploy again" }))
    expect(deploy).toHaveBeenCalledWith("web", "production")
    expect(await screen.findByText(/Could not deploy again. The server said: failed to accept deployment./)).toBeInTheDocument()
  })

  it("says when the deployment is gone, and when there is no log", async () => {
    open("/deployments/nothing")
    expect(await screen.findByText("This deployment does not exist any more.")).toBeInTheDocument()
  })

  it("treats a missing log file as no log", async () => {
    vi.spyOn(api, "deploymentLogs").mockRejectedValue(new APIError(404, "deployment_log_not_found"))
    open(page("old"))
    expect(await screen.findByText("This deploy has no log. Old logs go away in the cleanup.")).toBeInTheDocument()
  })
})

describe("logs", () => {
  const page = `${servicePage}/logs`

  it("follows the app, and keeps new lines for later while it is paused", async () => {
    const user = userEvent.setup()
    open(page)
    const log = await screen.findByRole("log", { name: "app log" })
    expect(LogSocket.last?.url).toContain("/api/deployments/live/logs/live?source=container")
    act(() => LogSocket.last?.onopen?.())
    expect(screen.getByText("Live", { selector: "[role=status]" })).toBeInTheDocument()
    LogSocket.last?.send({ t: "chunk", d: "listening\n" })
    expect(within(log).getByText("listening")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Pause" }))
    LogSocket.last?.send({ t: "chunk", d: "error: no database\n" })
    expect(screen.getByText("Paused")).toBeInTheDocument()
    expect(within(log).queryByText("error: no database")).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Continue" }))
    expect(within(log).getByText("error: no database")).toHaveClass("text-bad")
    expect(within(log).getAllByText("listening")).toHaveLength(1)

    await user.click(screen.getByRole("button", { name: "Clear" }))
    expect(within(log).queryByText("listening")).not.toBeInTheDocument()

    act(() => LogSocket.last?.onclose?.())
    expect(screen.getByText("Connection lost. Trying again.")).toBeInTheDocument()
  })

  it("shows all parts of an app, or one of them", async () => {
    mockServer({ container: { parts: ["web", "worker"].map((name) => ({ name, public: name === "web", status: "RUNNING" })) } })
    const user = userEvent.setup()
    open(`${servicePage}/logs`)
    const picker = await screen.findByRole("combobox", { name: "Part" })
    expect(picker).toHaveTextContent("All parts")
    expect(LogSocket.last?.url).not.toContain("part=")
    await user.click(picker)
    await user.click(await screen.findByRole("option", { name: "worker" }))
    expect(address()).toBe(`${servicePage}/logs?part=worker`)
    expect(LogSocket.last?.url).toContain("part=worker")
  })

  it("says that a stopped app has nothing to follow", async () => {
    mockServer({ state: { desired_state: "stopped" } })
    LogSocket.last = undefined
    open(page)
    expect(await screen.findByText(/The app is stopped, so there is nothing to follow/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Start" })).toBeInTheDocument()
    expect(LogSocket.last).toBeUndefined()
  })

  it("shows the last lines of an app that crashes", async () => {
    mockServer({ state: { current_container: { id: "c", docker_container_id: "c", internal_port: 3000, host_port: 1, status: "RUNNING", updated_at: "", runtime: { state: "crashing", restarts: 2, exit_code: 1 } } } })
    open(page)
    expect(await screen.findByRole("alert")).toHaveTextContent("The app does not run now")
    expect(screen.getByRole("log", { name: "app log" })).toBeInTheDocument()
  })

  it("has one Deploy button before the first deploy", async () => {
    mockServer({ stagingBranch: "develop" })
    open("/projects/shop/staging/web/logs")
    expect(await screen.findByText(/The app has no log yet/)).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: "Deploy" })).toHaveLength(1)
  })
})

describe("metrics", () => {
  const page = `${servicePage}/metrics`
  const sample = (secondsAgo: number, cpu: number, received: number) => ({ id: secondsAgo, service_id: "web", environment_id: "production", cpu_percent: cpu, memory_bytes: 142 * 1024 ** 2, network_rx_bytes: received, network_tx_bytes: 0, sampled_at: new Date(Date.now() - secondsAgo * 1000).toISOString() })

  it("shows the number now and the highest one, and keeps the range in the address", async () => {
    const user = userEvent.setup()
    const metrics = vi.spyOn(api, "serviceMetrics").mockResolvedValue({ supported: true, samples: [sample(600, 130, 0), sample(20, 4, 1000), sample(10, 12, 1000 + 20 * 1024 * 10)] })
    open(page)
    const cpu = await screen.findByRole("region", { name: "CPU" })
    expect(cpu).toHaveTextContent(/12%.*Highest 130%.*200%/)
    expect(within(cpu).getByRole("img", { name: "CPU since 1h ago. The highest was 130%." })).toBeInTheDocument()
    expect(screen.getByRole("region", { name: "Memory" })).toHaveTextContent("142 MB")
    expect(screen.getByRole("region", { name: "Network in" })).toHaveTextContent(/20 KB\/s/)
    expect(metrics).toHaveBeenCalledWith("web", "production", 360, expect.anything())

    await user.click(screen.getByRole("combobox", { name: "Time range" }))
    await user.click(await screen.findByRole("option", { name: "Last 2 hours" }))
    expect(address()).toBe(`${page}?range=2h`)
    await waitFor(() => expect(metrics).toHaveBeenCalledWith("web", "production", 720, expect.anything()))
  })

  it("says when the numbers are old", async () => {
    mockServer({ state: { desired_state: "stopped" } })
    vi.spyOn(api, "serviceMetrics").mockResolvedValue({ supported: true, stale: true, stale_reason: "service_stopped", samples: [sample(7200, 4, 0)] })
    open(page)
    expect(await screen.findByText("The app does not run now. The last ones are from 2h ago.")).toBeInTheDocument()
  })

  it("waits for the first samples", async () => {
    vi.spyOn(api, "serviceMetrics").mockResolvedValue({ supported: true, samples: [] })
    open(page)
    expect(await screen.findByText("Collecting the first samples. They come every 10 seconds.")).toBeInTheDocument()
  })

  it("can try again", async () => {
    vi.spyOn(api, "serviceMetrics").mockRejectedValue(new APIError(500, "list_service_metrics_failed"))
    open(page)
    expect(await screen.findByText("Could not load the metrics.")).toBeInTheDocument()
  })
})

describe("deployment lists", () => {
  it("shows every project, with what runs now on top and not twice", async () => {
    mockServer({ deployments: [deployment("new", "BUILDING", 1), live, old] })
    open("/deployments")
    expect(await screen.findByRole("region", { name: "Deploying Shop / web" })).toBeInTheDocument()
    const table = screen.getByRole("table", { name: "Deployments" })
    expect(within(table).getAllByRole("row")).toHaveLength(3)
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent(/Change of live.*Shop \/ web.*Production.*Live.*Push.*2h ago.*1m 00s/)
  })

  it("keeps the filters in the address and sends them to the server", async () => {
    const user = userEvent.setup()
    open("/deployments?project=shop&branch=main&from=2026-07-01&result=failed&by=nonsense")
    expect(await screen.findByText("No deployment matches these filters.")).toBeInTheDocument()
    expect(api.deployments).toHaveBeenCalledWith(expect.objectContaining({ applicationID: "shop", branch: "main", status: "FAILED", trigger: undefined, dateFrom: new Date("2026-07-01T00:00:00").toISOString() }), expect.anything())

    const branch = screen.getByRole("textbox", { name: "Branch" })
    await user.clear(branch)
    await user.type(branch, "next{Enter}")
    await waitFor(() => expect(address()).toContain("branch=next"))

    await user.click(screen.getAllByRole("button", { name: "Clear filters" })[0])
    await waitFor(() => expect(address()).toBe("/deployments"))
    expect(await screen.findByRole("link", { name: "Change of live" })).toBeInTheDocument()
  })

  it("goes to older deployments and back", async () => {
    const user = userEvent.setup()
    open(`${servicePage}/deployments`)
    await user.click(await screen.findByRole("button", { name: "Older" }))
    expect(address()).toBe(`${servicePage}/deployments?after=more`)
    await waitFor(() => expect(api.deployments).toHaveBeenCalledWith(expect.objectContaining({ serviceID: "web", environmentID: "production", cursor: "more" }), expect.anything()))
    await user.click(screen.getByRole("button", { name: "Newest" }))
    expect(address()).toBe(`${servicePage}/deployments`)
  })

  it("has no filter for the project inside a service", async () => {
    open(`${servicePage}/deployments`)
    await screen.findByRole("table", { name: "Deployments" })
    expect(screen.getByRole("combobox", { name: "Result" })).toBeInTheDocument()
    expect(screen.queryByRole("combobox", { name: "Project" })).not.toBeInTheDocument()
  })
})
