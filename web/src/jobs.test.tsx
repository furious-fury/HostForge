import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, APIError, type ScheduledJobDTO, type ScheduledJobRunDTO, type ServiceDTO } from "@/api"
import ApplicationsApp from "@/applications-app"
import { ThemeProvider } from "@/theme-provider"
import { ToastProvider } from "@/toast-provider"

const unknown = "0001-01-01T00:00:00Z"
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const times = { created_at: minutesAgo(9000), updated_at: minutesAgo(9000) }
const application = { id: "shop", name: "Shop", description: "", archived: false, ...times }
const production = { id: "production", application_id: "shop", name: "Production", slug: "production", kind: "production" as const, ...times }
const web = { id: "web", application_id: "shop", service_type: "application", name: "web", repo_url: "https://github.com/acme/shop.git", runtime: "auto", ...times } as ServiceDTO
const run = (more: Partial<ScheduledJobRunDTO> = {}): ScheduledJobRunDTO => ({ id: "newest", job_id: "job", command: "npm run cleanup", trigger_kind: "scheduled", status: "success", exit_code: 0, created_at: minutesAgo(30), started_at: minutesAgo(30), completed_at: minutesAgo(28), ...more })
const job = (more: Partial<ScheduledJobDTO> = {}): ScheduledJobDTO => ({ id: "job", service_id: "web", service_name: "web", application_id: "shop", application_name: "Shop", environment_id: "production", environment_name: "Production", name: "Cleanup", command: "npm run cleanup", schedule: "0 2 * * *", timezone: "Africa/Lagos", timeout_minutes: 60, enabled: true, failing: false, next_run_at: minutesAgo(-300), last_run: run(), ...more })
const saved = { name: "Cleanup", command: "npm run cleanup", schedule: "0 2 * * *", timezone: "Africa/Lagos", timeout_minutes: 60, enabled: true }

type Setup = { jobs?: ScheduledJobDTO[]; runs?: ScheduledJobRunDTO[]; service?: Partial<ServiceDTO>; stopped?: boolean }

function mockServer({ jobs = [job()], runs = [run()], service = {}, stopped = false }: Setup = {}) {
  const app = { ...web, ...service }
  const bindings = [{ service_id: "web", environment_id: "production", branch: "main", auto_deploy: true, active_deployment_id: "live", desired_state: stopped ? "stopped" as const : "running" as const, ...times }]
  vi.spyOn(api, "applications").mockResolvedValue({ applications: [application] })
  vi.spyOn(api, "application").mockResolvedValue({ application, environments: [production], services: [app], service_bindings: { web: bindings }, database_instances: {} })
  vi.spyOn(api, "service").mockResolvedValue({ service: app, bindings, environment_states: [], has_files_to_back_up: false })
  vi.spyOn(api, "deployments").mockResolvedValue({ deployments: [], next_cursor: "" })
  vi.spyOn(api, "systemStatus").mockResolvedValue({ version: "v1", checks: [] })
  vi.spyOn(api, "appScheduledJobs").mockResolvedValue({ jobs })
  vi.spyOn(api, "scheduledJobRuns").mockResolvedValue({ runs })
  vi.spyOn(api, "scheduledJobLog").mockImplementation(async (id) => ({ run: runs.find((item) => item.id === id)!, log: `output of ${id}\n` }))
}

function open(tab = "/jobs") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<MemoryRouter initialEntries={[`/projects/shop/production/web${tab}`]}><QueryClientProvider client={client}><ThemeProvider><ToastProvider><ApplicationsApp /></ToastProvider></ThemeProvider></QueryClientProvider></MemoryRouter>)
  return userEvent.setup()
}
const tray = async (name: string) => within(await screen.findByRole("region", { name }))
const change = async (user: ReturnType<typeof userEvent.setup>, input: HTMLElement, text: string) => { await user.clear(input); await user.type(input, text) }

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  mockServer()
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe("the Jobs tab", () => {
  it("is not there for a Docker Compose app", async () => {
    mockServer({ service: { runtime: "compose" } })
    open("/logs")
    const tabs = within(await screen.findByRole("navigation", { name: "Service navigation" }))
    expect(tabs.queryByRole("link", { name: "Jobs" })).not.toBeInTheDocument()
  })

  it("shows when each job runs and how its last run ended", async () => {
    mockServer({ jobs: [job(), job({ id: "mail", name: "Mail", schedule: "*/5 * * * *", enabled: false, last_run: null })] })
    open()
    const list = within(await screen.findByRole("table", { name: "Scheduled jobs" }))
    const row = within(list.getByRole("row", { name: /Cleanup/ }))
    expect(row.getByRole("link", { name: "Cleanup" })).toHaveAttribute("href", "/projects/shop/production/web/jobs/job")
    expect(row.getByText("Every day at 02:00 (Africa/Lagos)")).toBeInTheDocument()
    expect(row.getByText("in 5h")).toBeInTheDocument()
    expect(row.getByText("Worked")).toBeInTheDocument()
    const off = within(list.getByRole("row", { name: /Mail/ }))
    expect(off.getByText("Every 5 minutes")).toBeInTheDocument()
    expect(off.getByText("Off")).toBeInTheDocument()
    expect(off.getByText("None yet")).toBeInTheDocument()
  })

  it("turns a job off and keeps the rest of it", async () => {
    const update = vi.spyOn(api, "updateScheduledJob").mockResolvedValue({ job: job({ enabled: false }) })
    const user = open()
    await user.click(await screen.findByRole("switch", { name: "Run Cleanup on its schedule" }))
    expect(update).toHaveBeenCalledWith("job", { ...saved, enabled: false })
  })

  it("says that the jobs of a stopped app wait", async () => {
    mockServer({ stopped: true })
    open()
    expect(await screen.findByText("The app is stopped, so its jobs wait")).toBeInTheDocument()
  })

  it("adds a job and opens it", async () => {
    mockServer({ jobs: [] })
    const create = vi.spyOn(api, "createScheduledJob").mockResolvedValue({ job: job() })
    const user = open()
    await user.click(await screen.findByRole("link", { name: "Add a job" }))
    const form = await tray("Job")
    const add = form.getByRole("button", { name: "Add job" })
    expect(add).toBeDisabled()
    await user.type(form.getByLabelText("Name"), " Cleanup ")
    await user.type(form.getByLabelText("Command"), "npm run cleanup")
    await change(user, form.getByLabelText("Time limit (minutes)"), "2000")
    expect(form.getByText("Use a number from 1 to 1440.")).toBeInTheDocument()
    expect(add).toBeDisabled()
    await change(user, form.getByLabelText("Time limit (minutes)"), "60")
    vi.mocked(api.appScheduledJobs).mockResolvedValue({ jobs: [job()] })
    await user.click(add)
    expect(create).toHaveBeenCalledWith("web", "production", { ...saved, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })
    expect(await screen.findByRole("region", { name: "Cleanup" })).toBeInTheDocument()
  })

  it("keeps the form when the name is taken", async () => {
    vi.spyOn(api, "createScheduledJob").mockRejectedValue(new APIError(409, "scheduled_job_name_taken"))
    const user = open("/jobs/new")
    const form = await tray("Job")
    await user.type(form.getByLabelText("Name"), "Cleanup")
    await user.type(form.getByLabelText("Command"), "npm run cleanup")
    await user.click(form.getByRole("button", { name: "Add job" }))
    expect(await form.findByRole("alert")).toHaveTextContent("Not added. Another job of this app has this name.")
    expect(form.getByLabelText("Command")).toHaveValue("npm run cleanup")
  })
})

describe("the page of a job", () => {
  it("shows the output of the newest run, and of the one you pick", async () => {
    mockServer({ runs: [run(), run({ id: "older", status: "failed", error_code: "scheduled_job_exit_code", exit_code: 3 })] })
    const user = open("/jobs/job")
    expect(await screen.findByText("output of newest")).toBeInTheDocument()
    await user.click((await tray("Runs")).getByRole("button", { name: /Failed/ }))
    expect(await screen.findByText("output of older")).toBeInTheDocument()
    expect(screen.getByText("The command ended with exit code 3.")).toBeInTheDocument()
  })

  it("starts a run and stops it", async () => {
    const start = vi.spyOn(api, "runScheduledJob").mockResolvedValue({ run: run() })
    const stop = vi.spyOn(api, "stopScheduledJobRun").mockResolvedValue({ status: "stopping" })
    const user = open("/jobs/job")
    const now = await screen.findByRole("button", { name: "Run now: Cleanup" })
    const live = run({ id: "live", status: "running", completed_at: unknown })
    vi.mocked(api.appScheduledJobs).mockResolvedValue({ jobs: [job({ last_run: live })] })
    vi.mocked(api.scheduledJobRuns).mockResolvedValue({ runs: [live, run()] })
    vi.mocked(api.scheduledJobLog).mockResolvedValue({ run: live, log: "half way\n" })
    await user.click(now)
    expect(start).toHaveBeenCalledWith("job")
    expect(await screen.findByText("half way")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Run now/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Stop this run" }))
    await waitFor(() => expect(stop).toHaveBeenCalledWith("live"))
  })

  it("saves a change, and deletes the job", async () => {
    const update = vi.spyOn(api, "updateScheduledJob").mockResolvedValue({ job: job() })
    const remove = vi.spyOn(api, "deleteScheduledJob").mockResolvedValue({ status: "deleted" })
    const user = open("/jobs/job")
    const form = await tray("Settings")
    await change(user, form.getByLabelText("Command"), "npm run other")
    await user.click(form.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(update).toHaveBeenCalledWith("job", { ...saved, command: "npm run other" }))
    await user.click(form.getByRole("button", { name: "Delete job" }))
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }))
    expect(remove).toHaveBeenCalledWith("job")
    expect(await screen.findByRole("region", { name: "Scheduled jobs" })).toBeInTheDocument()
  })

  it("says that a deleted job is gone", async () => {
    mockServer({ jobs: [] })
    open("/jobs/job")
    expect(await screen.findByText("This job does not exist any more.")).toBeInTheDocument()
  })
})

describe("the Jobs page", () => {
  const openPage = (path: string) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<MemoryRouter initialEntries={[path]}><QueryClientProvider client={client}><ThemeProvider><ToastProvider><ApplicationsApp /></ToastProvider></ThemeProvider></QueryClientProvider></MemoryRouter>)
    return userEvent.setup()
  }

  it("lists the jobs of every app and finds one", async () => {
    mockServer({ stopped: true })
    vi.spyOn(api, "scheduledJobs").mockResolvedValue({ jobs: [job(), job({ id: "mail", name: "Mail", command: "node mail.js", service_id: "blog", service_name: "blog", application_name: "Site" })] })
    const user = openPage("/jobs")
    const list = within(await screen.findByRole("table", { name: "Scheduled jobs" }))
    const row = within(list.getByRole("row", { name: /Cleanup/ }))
    expect(row.getByRole("link", { name: "web" })).toHaveAttribute("href", "/projects/shop/production/web/jobs")
    expect(row.getByText("Shop, Production")).toBeInTheDocument()
    expect(await row.findByText("App is stopped")).toBeInTheDocument()
    expect(within(list.getByRole("row", { name: /Mail/ })).getByText("in 5h")).toBeInTheDocument()
    await user.type(screen.getByLabelText("Search jobs"), "site")
    expect(screen.getByText("1 of 2")).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Cleanup" })).not.toBeInTheDocument()
  })

  it("asks for the app when you add a job", async () => {
    Element.prototype.scrollIntoView = vi.fn()
    const project = { application, environments: [production], services: [web, { ...web, id: "api", name: "api" }, { ...web, id: "stack", name: "stack", runtime: "compose" }] }
    const binding = (id: string) => [{ service_id: id, environment_id: "production", branch: "main", auto_deploy: true, active_deployment_id: "live", desired_state: "running" as const, ...times }]
    vi.mocked(api.application).mockResolvedValue({ ...project, service_bindings: { web: binding("web"), api: binding("api"), stack: binding("stack") }, database_instances: {} } as Awaited<ReturnType<typeof api.application>>)
    const create = vi.spyOn(api, "createScheduledJob").mockResolvedValue({ job: job({ service_id: "api" }) })
    const user = openPage("/jobs/new")
    const app = await screen.findByRole("combobox", { name: "App" })
    await user.type(screen.getByLabelText("Name"), "Cleanup")
    await user.type(screen.getByLabelText("Command"), "npm run cleanup")
    expect(screen.getByRole("button", { name: "Add job" })).toBeDisabled()
    await user.click(app)
    expect(screen.queryByRole("option", { name: /stack/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole("option", { name: "api, Shop, Production" }))
    await user.click(screen.getByRole("button", { name: "Add job" }))
    expect(create).toHaveBeenCalledWith("api", "production", expect.objectContaining({ name: "Cleanup" }))
  })
})
