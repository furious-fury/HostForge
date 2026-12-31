import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, APIError, type ApplicationDTO, type DatabaseInstanceDTO, type DeploymentDTO, type ServiceDTO, type ServiceEnvironmentDTO, type SettingsDTO } from "@/api"
import ApplicationsApp from "@/applications-app"
import { ThemeProvider } from "@/theme-provider"
import { ToastProvider } from "@/toast-provider"

const times = { created_at: new Date(Date.now() - 3_600_000).toISOString(), updated_at: new Date().toISOString() }
const environments = (["Production", "Staging"] as const).map((name) => ({ id: name.toLowerCase(), application_id: "shop", name, slug: name.toLowerCase(), kind: name.toLowerCase() as "production" | "staging", ...times }))
const service = (id: string, more: Partial<ServiceDTO> = {}) => ({ id, application_id: "shop", service_type: "application", name: id, repo_url: "https://github.com/acme/shop", internal_port: 3000, ...times, ...more }) as ServiceDTO
const web = service("web", { stack_kind: "node_vite", stack_label: "Node.js · Vite" })
const orders = service("orders-db", { service_type: "database", stack_kind: "postgresql", stack_label: "PostgreSQL" })
const binding = (environmentID: string, more: Partial<ServiceEnvironmentDTO> = {}) => ({ service_id: "web", environment_id: environmentID, branch: "main", auto_deploy: true, active_deployment_id: "live", desired_state: "running", ...times, ...more }) as ServiceEnvironmentDTO
const instance = (more: Partial<DatabaseInstanceDTO> = {}) => ({ id: "orders-1", service_id: "orders-db", environment_id: "production", network_alias: "orders", internal_port: 5432, desired_state: "running", status: "healthy", ...times, ...more }) as DatabaseInstanceDTO
const deployment = { id: "live", status: "SUCCESS", service_id: "web", environment_id: "production", application_id: "shop", service_name: "web", is_active: true, ...times } as DeploymentDTO

// The server counts what should run, so it calls a crashing app "running".
const shop: ApplicationDTO = {
  id: "shop", name: "Shop", description: "The online shop", archived: false, ...times, service_count: 2, domain_count: 3, latest_deployment: deployment,
  environment_health: [
    { environment_id: "production", name: "Production", kind: "production", service_count: 2, configured_count: 2, running_count: 2, status: "healthy" },
    { environment_id: "staging", name: "Staging", kind: "staging", service_count: 1, configured_count: 0, running_count: 0, status: "empty" },
  ],
}
const old: ApplicationDTO = { ...shop, id: "old", name: "Old blog", description: "", archived: true, latest_deployment: undefined }

type Setup = { projects?: ApplicationDTO[]; services?: ServiceDTO[]; bindings?: ServiceEnvironmentDTO[]; instances?: DatabaseInstanceDTO[]; crashing?: boolean }

function mockServer({ projects = [shop, old], services = [web, orders], bindings = [binding("production"), binding("staging", { branch: "", active_deployment_id: "" })], instances = [instance()], crashing = false }: Setup = {}) {
  vi.spyOn(api, "applications").mockResolvedValue({ applications: projects })
  vi.spyOn(api, "application").mockImplementation(async (id) => {
    if (id !== "shop") throw new APIError(404, "application_not_found")
    return { application: shop, environments, services, service_bindings: { web: bindings }, database_instances: { "orders-db": instances } }
  })
  const container = { id: "c", docker_container_id: "c", internal_port: 3000, host_port: 1, status: "RUNNING", updated_at: "", runtime: { state: crashing ? "crashing" as const : "running" as const, restarts: 4 } }
  vi.spyOn(api, "service").mockImplementation(async (id) => id === "web"
    ? { service: web, bindings, environment_states: bindings.map((item) => ({ ...item, public_url: "https://shop.example.com", current_container: item.active_deployment_id ? container : undefined })) }
    : { service: orders, bindings: [], environment_states: [], database_bindings: { "orders-1": [{ id: "k", database_instance_id: "orders-1", environment_id: "production", consumer_service_id: "web", variable_key: "DATABASE_URL", replace_existing: false }] } } as unknown as Awaited<ReturnType<typeof api.service>>)
  vi.spyOn(api, "deployments").mockResolvedValue({ deployments: [deployment], next_cursor: "" })
  vi.spyOn(api, "databaseBackups").mockResolvedValue({ backups: [{ id: "b", database_instance_id: "orders-1", status: "failed", trigger_kind: "scheduled", ...times }] } as Awaited<ReturnType<typeof api.databaseBackups>>)
  vi.spyOn(api, "systemStatus").mockResolvedValue({ version: "v1", checks: [] })
  vi.spyOn(api, "settings").mockResolvedValue({ dns: { server_ipv4: "203.0.113.7" } } as SettingsDTO)
  vi.spyOn(api, "githubInstallations").mockResolvedValue({ installations: [] })
}

function Address() {
  const { pathname, search } = useLocation()
  return <output data-testid="address">{pathname + search}</output>
}

function open(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ThemeProvider><ToastProvider><ApplicationsApp /><Address /></ToastProvider></ThemeProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  return userEvent.setup()
}
const address = () => screen.getByTestId("address").textContent
const row = async (table: string, name: RegExp) => within(await screen.findByRole("table", { name: table })).getByRole("row", { name })

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
})

const folder = async (name: string) => (await screen.findByRole("link", { name })).closest("li")!

describe("the project folders", () => {
  it("has one status and a link to the project", async () => {
    mockServer()
    open("/projects")
    const shop = await folder("Shop")
    expect(within(shop).getByRole("link", { name: "Shop" })).toHaveAttribute("href", "/projects/shop")
    // Staging was never set up, so it does not make the project look half down.
    expect(shop).toHaveTextContent("Running2 services")
  })

  it("does not call a crashing app running", async () => {
    mockServer({ crashing: true })
    open("/projects")
    expect(await folder("Shop")).toHaveTextContent("1 failed2 services")
  })

  it("says when a project is empty, and remembers the list", async () => {
    mockServer({ services: [], instances: [], bindings: [] })
    const user = open("/projects")
    expect(await folder("Shop")).toHaveTextContent("EmptyNo services")
    expect(screen.getByRole("button", { name: "Grid" })).toHaveAttribute("aria-pressed", "true")
    await user.click(screen.getByRole("button", { name: "List" }))
    expect(screen.getByRole("table", { name: "Projects" })).toBeInTheDocument()
    expect(window.localStorage.getItem("hostforge-projects-view")).toBe("list")
  })
})

describe("the actions of a project", () => {
  const openMenu = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(await screen.findByRole("button", { name: `Actions for ${name}` }))
    return within(await screen.findByRole("menu"))
  }

  it("has the actions, with links to the project", async () => {
    mockServer()
    const user = open("/projects")
    const menu = await openMenu(user, "Shop")
    expect(menu.getAllByRole("menuitem").map(({ textContent }) => textContent)).toEqual(["Rename", "Add a service", "Shared variables", "Archive", "Delete"])
    expect(menu.getByRole("menuitem", { name: "Shared variables" })).toHaveAttribute("href", "/projects/shop/production/variables")
    await user.click(menu.getByRole("menuitem", { name: "Add a service" }))
    await waitFor(() => expect(address()).toBe("/projects/shop/services/new?environment=production"))
  })

  it("renames the project, and gives the focus back", async () => {
    mockServer()
    const update = vi.spyOn(api, "updateApplication").mockResolvedValue({ application: shop })
    const user = open("/projects")
    await user.click((await openMenu(user, "Shop")).getByRole("menuitem", { name: "Rename" }))
    const dialog = within(await screen.findByRole("dialog", { name: "Rename Shop" }))
    const name = dialog.getByLabelText("Name")
    expect(dialog.getByRole("button", { name: "Rename" })).toBeDisabled()
    await user.clear(name)
    expect(name).toHaveAccessibleDescription("The project needs a name.")
    await user.type(name, " Store {Enter}")
    expect(update).toHaveBeenCalledWith("shop", { name: "Store" })
    expect(await screen.findByText("Shop is now Store.")).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole("button", { name: "Actions for Shop" })).toHaveFocus())
  })

  it("deletes the project after you type its name", async () => {
    mockServer({ services: [web] })
    const remove = vi.spyOn(api, "deleteApplication").mockResolvedValue({ status: "deleted" } as Awaited<ReturnType<typeof api.deleteApplication>>)
    const user = open("/projects")
    await user.click((await openMenu(user, "Shop")).getByRole("menuitem", { name: "Delete" }))
    const dialog = within(await screen.findByRole("alertdialog", { name: "Delete Shop?" }))
    expect(dialog.getByText(/^web stops in Production and Staging/)).toBeInTheDocument()
    expect(dialog.getByRole("button", { name: "Delete project" })).toBeDisabled()
    await user.type(dialog.getByRole("textbox"), "Shop")
    vi.mocked(api.applications).mockResolvedValue({ applications: [old] })
    await user.click(dialog.getByRole("button", { name: "Delete project" }))
    expect(remove).toHaveBeenCalledWith("shop")
    expect(await screen.findByText("Shop deleted.")).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole("link", { name: "Shop" })).not.toBeInTheDocument())
  })

  it("names the databases that must go first", async () => {
    mockServer()
    const user = open("/projects")
    await user.click((await openMenu(user, "Shop")).getByRole("menuitem", { name: "Delete" }))
    const dialog = within(await screen.findByRole("alertdialog", { name: "Delete the databases of Shop first" }))
    expect(dialog.getByRole("link", { name: "Open orders-db" })).toHaveAttribute("href", "/projects/shop/services/orders-db/settings")
    expect(dialog.queryByRole("textbox")).not.toBeInTheDocument()
    expect(dialog.queryByRole("button", { name: "Delete project" })).not.toBeInTheDocument()
  })

  it("restores an archived project", async () => {
    mockServer()
    const update = vi.spyOn(api, "updateApplication").mockResolvedValue({ application: old })
    const user = open("/projects?archived=1")
    const menu = await openMenu(user, "Old blog")
    expect(menu.getAllByRole("menuitem").map(({ textContent }) => textContent)).toEqual(["Rename", "Restore", "Delete"])
    await user.click(menu.getByRole("menuitem", { name: "Restore" }))
    expect(update).toHaveBeenCalledWith("old", { archived: false })
  })
})

describe("the list of projects", () => {
  beforeEach(() => window.localStorage.setItem("hostforge-projects-view", "list"))

  it("shows the health of each environment, and hides an empty one", async () => {
    mockServer()
    open("/projects")

    const project = await row("Projects", /Shop/)
    expect(within(project).getByRole("link", { name: "Shop" })).toHaveAttribute("href", "/projects/shop")
    expect(within(project).getByRole("link", { name: "Production Running" })).toHaveAttribute("href", "/projects/shop/production")
    expect(project).not.toHaveTextContent("Staging")
    expect(within(project).getByRole("link", { name: /Live/ })).toHaveAttribute("href", "/projects/shop/production/web/deployments/live")
  })

  it("does not call a crashing app running", async () => {
    mockServer({ crashing: true })
    open("/projects")
    expect(await row("Projects", /Shop/)).toHaveTextContent("1 failed")
  })

  it("searches, and has its own words when nothing matches", async () => {
    mockServer()
    const user = open("/projects")
    await row("Projects", /Shop/)
    const search = screen.getByRole("searchbox", { name: "Search projects" })
    await user.type(search, "online")
    expect(await row("Projects", /Shop/)).toBeInTheDocument()
    await user.type(search, " nothing")
    expect(screen.getByText("No project matches “online nothing”.")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Clear search" }))
    expect(await row("Projects", /Shop/)).toBeInTheDocument()
  })

  it("keeps archived projects behind a filter", async () => {
    mockServer()
    const user = open("/projects")
    await row("Projects", /Shop/)
    expect(screen.queryByRole("link", { name: "Old blog" })).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Archived (1)" }))
    expect(await row("Projects", /Old blog/)).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Shop" })).not.toBeInTheDocument()
    expect(address()).toBe("/projects?archived=1")
  })

  it("offers the first project, and a new try after an error", async () => {
    mockServer({ projects: [] })
    vi.mocked(api.applications).mockRejectedValue(new Error("down"))
    const user = open("/projects")
    const again = await screen.findByRole("button", { name: "Try again" })
    vi.mocked(api.applications).mockResolvedValue({ applications: [] })
    await user.click(again)
    expect(await screen.findByText(/No projects yet/)).toBeInTheDocument()
  })
})

describe("a new project", () => {
  it("is made with Enter and opens Add service", async () => {
    mockServer()
    const create = vi.spyOn(api, "createApplication").mockResolvedValue({ application: shop })
    const user = open("/projects/new")
    const name = await screen.findByLabelText("Name")
    expect(screen.getByRole("button", { name: "Create project" })).toBeDisabled()
    await user.type(name, "  Shop {Enter}")

    await waitFor(() => expect(address()).toBe("/projects/shop/services/new"))
    expect(create).toHaveBeenCalledExactlyOnceWith({ name: "Shop", description: "" })
  })

  it("keeps the text and says why when the server refuses", async () => {
    mockServer()
    vi.spyOn(api, "createApplication").mockRejectedValue(new Error("create_application_failed"))
    const user = open("/projects/new")
    await user.type(await screen.findByLabelText("Name"), "Shop{Enter}")

    expect(await screen.findByRole("alert")).toHaveTextContent("The project was not createdThe server said: create application failed.")
    expect(screen.getByLabelText("Name")).toHaveValue("Shop")
    expect(address()).toBe("/projects/new")
  })
})

describe("a project", () => {
  it.each(["/projects/shop", "/projects/shop/services", "/projects/shop/unknown"])("%s opens Production", async (path) => {
    mockServer()
    open(path)
    expect(await screen.findByRole("heading", { name: "Shop" })).toBeInTheDocument()
    await waitFor(() => expect(address()).toBe("/projects/shop/production"))
  })

  it("shows apps with their address, and databases with their backup and apps", async () => {
    mockServer()
    open("/projects/shop/production")

    const app = await row("Apps", /web/)
    expect(within(app).getByRole("link", { name: "web" })).toHaveAttribute("href", "/projects/shop/production/web")
    expect(within(app).getByRole("img", { name: "Node.js · Vite stack icon" })).toHaveAttribute("src", "/vite.png")
    expect(app).toHaveTextContent("Running")
    expect(within(app).getByRole("link", { name: /shop.example.com/ })).toHaveAttribute("href", "https://shop.example.com")
    expect(within(app).getByRole("button", { name: "Deploy web, Production" })).toBeEnabled()

    const database = await row("Databases", /orders-db/)
    expect(within(database).getByRole("img", { name: "PostgreSQL database icon" })).toHaveAttribute("src", "/db/postgresql.png")
    expect(await within(database).findByText("Failed")).toBeInTheDocument()
    expect(within(database).getByRole("cell", { name: /web/ })).toBeInTheDocument()
    expect(screen.queryByRole("table", { name: "Deleted databases" })).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Add service" })).toHaveAttribute("href", "/projects/shop/services/new?environment=production")
  })

  it("lists a service that is not set up in the other environment", async () => {
    mockServer()
    const user = open("/projects/shop/production")
    await user.click(within(await screen.findByRole("navigation", { name: "Environment" })).getByRole("link", { name: "Staging" }))

    const app = await row("Apps", /web/)
    expect(app).toHaveTextContent("Not set up")
    expect(within(app).getByRole("link", { name: "Set up web in Staging" })).toHaveAttribute("href", "/projects/shop/staging/web/settings")
    const tabs = screen.getByRole("navigation", { name: "Project navigation" })
    expect(within(tabs).getByRole("link", { name: "Variables" })).toHaveAttribute("href", "/projects/shop/staging/variables")
  })

  it("keeps a deleted database within reach while its data exists", async () => {
    mockServer({ instances: [instance({ status: "deleted", desired_state: "deleted", purge_after: "2027-01-05T09:00:00Z" })] })
    open("/projects/shop/production")

    const database = await row("Deleted databases", /orders-db/)
    expect(within(database).getByRole("link", { name: "orders-db" })).toHaveAttribute("href", "/projects/shop/production/orders-db")
    expect(database).toHaveTextContent("2027")
    expect(screen.queryByRole("table", { name: "Databases" })).not.toBeInTheDocument()
  })

  it("has one Add service button when it is empty", async () => {
    mockServer({ services: [] })
    open("/projects/shop/production")
    expect(await screen.findByText(/Nothing in this project yet/)).toBeInTheDocument()
    expect(screen.getAllByRole("link", { name: "Add service" })).toHaveLength(1)
  })

  it("says when a project is gone", async () => {
    mockServer()
    open("/projects/gone/production")
    expect(await screen.findByText("This project does not exist any more.")).toBeInTheDocument()
  })

  it("still shows the services when one request fails", async () => {
    mockServer()
    vi.mocked(api.deployments).mockRejectedValue(new Error("down"))
    open("/projects/shop/production")
    expect(await row("Apps", /web/)).toHaveTextContent("Running")
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument()
  })

  it("goes back from an app to the same environment", async () => {
    mockServer()
    open("/projects/shop/staging/web")
    const path = await screen.findByRole("navigation", { name: "Breadcrumb" })
    expect(await within(path).findByRole("link", { name: "Shop" })).toHaveAttribute("href", "/projects/shop/staging")
  })
})
