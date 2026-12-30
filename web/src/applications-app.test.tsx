import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, describe, expect, it, vi } from "vitest"

import { api, type ApplicationDTO, type EnvironmentDTO, type ServiceDTO } from "@/api"
import ApplicationsApp from "@/applications-app"
import { ThemeProvider } from "@/theme-provider"
import { ToastProvider } from "@/toast-provider"

const application: ApplicationDTO = {
  id: "c3421358d5f219b18e37bcaec5609a8f",
  name: "test",
  description: "",
  archived: false,
  created_at: "2026-07-15T08:28:02Z",
  updated_at: "2026-07-15T08:28:02Z",
  environment_health: [
    { environment_id: "env-production", name: "Production", kind: "production", service_count: 0, running_count: 0, status: "empty" },
    { environment_id: "env-staging", name: "Staging", kind: "staging", service_count: 0, running_count: 0, status: "empty" },
  ],
  service_count: 0,
  healthy_service_count: 0,
  domain_count: 0,
}

const environments: EnvironmentDTO[] = application.environment_health!.map((environment) => ({
  id: environment.environment_id,
  application_id: application.id,
  name: environment.name,
  slug: environment.kind,
  kind: environment.kind as EnvironmentDTO["kind"],
  created_at: application.created_at,
  updated_at: application.updated_at,
}))

const service: ServiceDTO = {
  service_type: "application",
  id: "service-1",
  application_id: application.id,
  name: "Fundraiser",
  repo_url: "https://github.com/acme/fundraiser",
  stack_kind: "node_vite",
  stack_label: "Node.js · Vite",
  github_installation_id: 42,
  root_directory: "",
  runtime: "auto",
  install_cmd: "",
  build_cmd: "",
  start_cmd: "",
  internal_port: 3000,
  health_check_path: "/",
  created_at: application.created_at,
  updated_at: application.updated_at,
}

function mockShellAPI() {
  vi.spyOn(api, "applications").mockResolvedValue({ applications: [application] })
  vi.spyOn(api, "application").mockResolvedValue({ application, environments, services: [], service_bindings: {} })
  vi.spyOn(api, "deployments").mockResolvedValue({ deployments: [], next_cursor: "" })
  vi.spyOn(api, "hostSnapshot").mockResolvedValue({ supported: false, error_code: "unsupported_host" })
  vi.spyOn(api, "hostHistory").mockResolvedValue({ supported: false, error_code: "unsupported_host", samples: [] })
  vi.spyOn(api, "systemStatus").mockResolvedValue({ version: "v0.8.0", checks: [{ id: "docker", label: "Docker daemon", status: "RUNNING" }] })
  vi.spyOn(api, "settings").mockRejectedValue(new Error("not asked here"))
  vi.spyOn(api, "onboarding").mockResolvedValue({ onboarding: { bootstrap_complete: false, bootstrap_enabled: false, bootstrap_expires_at: "", bootstrap_https_port: 443, bootstrap_public_ip: "", completed_at: "0001-01-01T00:00:00Z", github_app_complete: false, permanent_ingress_complete: false, platform_domain: "" } })
  vi.spyOn(api, "githubInstallations").mockResolvedValue({ installations: [] })
  vi.spyOn(api, "service").mockResolvedValue({ service, bindings: [], environment_states: [] })
  vi.spyOn(api, "repositoryBranches").mockResolvedValue({ branches: ["main"], default_branch: "main" })
}

function renderApp(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={client}>
        <ThemeProvider>
          <ToastProvider><ApplicationsApp /></ToastProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
})

describe("project shell with a newly created empty project", () => {
  it("offers the first deploy, the menu and unfinished setup", async () => {
    mockShellAPI()
    renderApp("/")

    expect(await screen.findByRole("link", { name: "Deploy your first app" })).toHaveAttribute("href", `/projects/${application.id}/services/new`)
    expect(screen.getByRole("link", { name: "Continue setup" })).toHaveAttribute("href", "/onboarding")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    const menu = screen.getByRole("navigation", { name: "Main" })
    expect(within(menu).getAllByRole("link").map((link) => link.textContent?.trim())).toEqual(["Overview", "Projects", "Deployments", "Observability", "Health", "Settings"])
    expect(within(menu).getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page")
  })

  it("folds the menu to icons and remembers it", async () => {
    const user = userEvent.setup()
    mockShellAPI()
    const first = renderApp("/projects")
    await user.click(await screen.findByRole("button", { name: "Fold the menu" }))
    expect(screen.queryByText("Server healthy")).not.toBeInTheDocument()
    first.unmount()

    renderApp("/projects")
    await user.click(await screen.findByRole("button", { name: "Open the menu" }))
    expect(await screen.findByText("Server healthy")).toBeInTheDocument()
  })

  it("opens the full menu from More on a phone and closes it after a choice", async () => {
    const user = userEvent.setup()
    mockShellAPI()
    renderApp("/projects")
    const bar = await screen.findByRole("navigation", { name: "Quick menu" })
    await user.click(within(bar).getByRole("button", { name: "More" }))
    const dialog = screen.getByRole("dialog", { name: "Menu" })
    await user.click(within(dialog).getByRole("link", { name: "Overview" }))

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(await screen.findByRole("heading", { name: "Overview" })).toBeInTheDocument()
  })

  it("says when HostForge stops answering, and when it is back", async () => {
    const user = userEvent.setup()
    mockShellAPI()
    vi.spyOn(api, "systemStatus").mockRejectedValueOnce(new Error("Failed to fetch"))
    renderApp("/projects")

    expect(await screen.findByText("HostForge does not answer")).toBeInTheDocument()
    expect(screen.getByText("No answer")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Try now" }))
    expect(await screen.findByText("HostForge answers again.")).toBeInTheDocument()
    expect(screen.queryByText("HostForge does not answer")).not.toBeInTheDocument()
  })

  it("gives a way back from an address that does not exist", async () => {
    mockShellAPI()
    renderApp("/nothing/here")
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Go to Overview" })).toHaveAttribute("href", "/")
  })

  it("uses database engine icons in the project overview service list", async () => {
    mockShellAPI()
    const databaseService: ServiceDTO = {
      ...service,
      id: "database-1",
      service_type: "database",
      name: "Primary database",
      repo_url: "",
      stack_kind: "postgresql",
      stack_label: "PostgreSQL",
      internal_port: 5432,
    }
    vi.spyOn(api, "application").mockResolvedValue({ application, environments, services: [databaseService], service_bindings: {} })

    renderApp(`/projects/${application.id}`)

    expect(await screen.findByRole("img", { name: "PostgreSQL database icon" })).toHaveAttribute("src", "/db/postgresql.png")
    expect(screen.getByText("HostForge managed database")).toBeInTheDocument()
  })

  it("renders the add-service GitHub prerequisite state", async () => {
	const user = userEvent.setup()
    mockShellAPI()
    renderApp(`/projects/${application.id}/services/new`)
	await user.click(await screen.findByRole("button", { name: /configure app/i }))
    expect(await screen.findByText("No active GitHub installation")).toBeInTheDocument()
    const breadcrumbs = screen.getByRole("navigation", { name: "Breadcrumb" })
    expect(breadcrumbs).toHaveTextContent("Projects")
    expect(breadcrumbs).toHaveTextContent("Services")
    expect(breadcrumbs).toHaveTextContent("New service")
    expect(breadcrumbs.closest("header")).toBeNull()
  })

  it("offers operational project filters instead of raw deployment states", async () => {
    const user = userEvent.setup()
    mockShellAPI()
    renderApp("/projects")

    expect(await screen.findByRole("heading", { name: "Projects" })).toBeInTheDocument()
    for (const label of ["Production live", "Staging only", "Needs attention", "Setup needed", "Archived"]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument()
    }
    expect(screen.queryByRole("button", { name: "Not deployed" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "No services" })).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Setup needed" }))
    expect(screen.getByRole("link", { name: /test/i })).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Production live" }))
    expect(screen.getByText("No projects match this view")).toBeInTheDocument()
    expect(screen.getByText("You do not currently have any projects in the production live category.")).toBeInTheDocument()
    expect(screen.queryByText("Create your first project")).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "View all projects" }))
    expect(screen.getByRole("link", { name: /test/i })).toBeInTheDocument()
  })

  it.each([
    ["Domains", `/projects/${application.id}/domains`],
    ["Settings", `/projects/${application.id}/settings`],
  ])("keeps project navigation visible on %s", async (activeTab, path) => {
    mockShellAPI()
    renderApp(path)

    expect(await screen.findByRole("heading", { name: activeTab === "Settings" ? "Project settings" : "Domains" })).toBeInTheDocument()
    const tabs = screen.getByRole("navigation", { name: "Project navigation" })
    for (const label of ["Overview", "Services", "Deployments", "Domains", "Environment", "Activity", "Settings"]) {
      expect(within(tabs).getByRole("link", { name: label })).toBeInTheDocument()
    }
    expect(within(tabs).getByRole("link", { name: activeTab })).toHaveAttribute("aria-current", "page")
  })

  it.each([
    ["Domains", `/projects/${application.id}/services/${service.id}/domains`],
    ["Settings", `/projects/${application.id}/services/${service.id}/settings`],
  ])("opens the %s tab of a service from its old address", async (activeTab, path) => {
    mockShellAPI()
    renderApp(path)

    const tabs = await screen.findByRole("navigation", { name: "Service navigation" })
    for (const label of ["Overview", "Deployments", "Logs", "Metrics", "Variables", "Domains", "Settings"]) {
      expect(within(tabs).getByRole("link", { name: label })).toBeInTheDocument()
    }
    expect(within(tabs).getByRole("link", { name: activeTab })).toHaveAttribute("aria-current", "page")
  })

  it("shows one New project button on each screen size", async () => {
    mockShellAPI()
    renderApp("/projects")
    await screen.findByRole("heading", { name: "Projects" })

    const topBar = screen.getByRole("link", { name: "New project" })
    const page = screen.getByRole("button", { name: "New project" })
    expect(topBar).toHaveClass("max-md:hidden")
    expect(page).toHaveClass("md:hidden")
    expect(screen.queryByRole("button", { name: "Create project" })).not.toBeInTheDocument()
  })
})
