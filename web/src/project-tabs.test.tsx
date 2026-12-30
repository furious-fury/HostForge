import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, describe, expect, it, vi } from "vitest"

import { api, APIError, type DomainDTO, type EnvironmentVariableDTO, type ServiceDTO, type ServiceEnvironmentDTO, type SettingsDTO } from "@/api"
import ApplicationsApp from "@/applications-app"
import { ThemeProvider } from "@/theme-provider"
import { ToastProvider } from "@/toast-provider"

const times = { created_at: "2026-07-01T00:00:00Z", updated_at: "2026-07-01T00:00:00Z" }
const shop = { id: "shop", name: "Shop", description: "The online shop", archived: false, ...times }
const environments = (["Production", "Staging"] as const).map((name) => ({ id: name.toLowerCase(), application_id: "shop", name, slug: name.toLowerCase(), kind: name.toLowerCase() as "production" | "staging", ...times }))
const service = (id: string, type = "application") => ({ id, application_id: "shop", service_type: type, name: id, repo_url: "", internal_port: 3000, ...times }) as ServiceDTO
const binding = (id: string, environmentID: string, branch = "main") => ({ service_id: id, environment_id: environmentID, branch, auto_deploy: true, active_deployment_id: "", desired_state: "running", ...times }) as ServiceEnvironmentDTO
const domain = (id: string, name: string, app: string): DomainDTO => ({ id, application_id: "shop", environment_id: "production", service_id: app, domain_name: name, url: `https://${name}`, kind: "custom", ssl_status: "ACTIVE", publish_state: "published", ...times })
const variable = (key: string): EnvironmentVariableDTO => ({ id: key, application_id: "shop", environment_id: "production", service_id: "", key, value_last4: "x9f2", ...times })

type Setup = { services?: ServiceDTO[]; domains?: DomainDTO[]; variables?: EnvironmentVariableDTO[]; archived?: boolean }

function mockServer({ services = [service("web"), service("api")], domains = [], variables = [], archived = false }: Setup = {}) {
  const application = { ...shop, archived }
  vi.spyOn(api, "applications").mockResolvedValue({ applications: [application] })
  vi.spyOn(api, "application").mockResolvedValue({ application, environments, services, service_bindings: { web: [binding("web", "production")], api: [binding("api", "production"), binding("api", "staging")] }, database_instances: {} })
  vi.spyOn(api, "service").mockImplementation(async (id) => ({ service: service(id), bindings: [], environment_states: [] }))
  vi.spyOn(api, "deployments").mockResolvedValue({ deployments: [], next_cursor: "" })
  vi.spyOn(api, "domains").mockResolvedValue({ domains, dns_guidance: { ipv4: "203.0.113.7", ipv4_source: "detected", ipv6_source: "omitted", records: [] } })
  vi.spyOn(api, "environmentVariables").mockResolvedValue({ variables })
  vi.spyOn(api, "systemStatus").mockResolvedValue({ version: "v1", checks: [] })
  vi.spyOn(api, "settings").mockResolvedValue({ dns: { server_ipv4: "203.0.113.7" } } as SettingsDTO)
}

function Address() {
  const { pathname, search } = useLocation()
  return <output data-testid="address">{pathname + search}</output>
}
const address = () => screen.getByTestId("address").textContent

function open(path: string) {
  render(
    <MemoryRouter initialEntries={[`/projects/shop/${path}`]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ThemeProvider><ToastProvider><ApplicationsApp /><Address /></ToastProvider></ThemeProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  return userEvent.setup()
}
const tray = async (name: string) => within(await screen.findByRole("region", { name }))
const confirm = async (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name }))

afterEach(() => vi.restoreAllMocks())

describe("the tabs of a project", () => {
  it.each([
    ["domains", "/projects/shop/production/domains"],
    ["environment?environment=Staging", "/projects/shop/staging/variables"],
  ])("opens the old address %s in its environment", async (path, target) => {
    mockServer()
    open(path)
    await waitFor(() => expect(address()).toBe(target))
  })

  it("opens the activity of a project from its old address", async () => {
    mockServer()
    vi.spyOn(api, "events").mockResolvedValue({ events: [], next_cursor: "" })
    open("activity?environment=staging")
    await waitFor(() => expect(address()).toBe("/activity?project=shop"))
  })

  it("keeps the environment between the tabs, also through Settings", async () => {
    mockServer()
    const user = open("staging/domains")
    const tab = async (name: string) => user.click(within(await screen.findByRole("navigation", { name: "Project navigation" })).getByRole("link", { name }))
    expect(await screen.findByRole("link", { name: "Production" })).toHaveAttribute("href", "/projects/shop/production/domains")
    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent(/^ProjectsShopDomains$/)
    await tab("Settings")
    expect(await screen.findByRole("region", { name: "Details" })).toBeInTheDocument()
    await tab("Variables")
    expect(address()).toBe("/projects/shop/staging/variables")
  })
})

describe("project domains", () => {
  it("says which app each domain opens", async () => {
    mockServer({ domains: [domain("1", "shop.example.com", "web"), domain("2", "api.example.com", "api")] })
    open("production/domains")
    const row = within(await screen.findByRole("table", { name: "Domains" })).getByRole("row", { name: /api\.example\.com/ })
    expect(within(row).getByRole("link", { name: "api" })).toHaveAttribute("href", "/projects/shop/production/api/domains")
  })

  it("asks which app a new domain opens", async () => {
    mockServer()
    const create = vi.spyOn(api, "createDomain").mockResolvedValue({} as Awaited<ReturnType<typeof api.createDomain>>)
    const user = open("production/domains")
    await user.click(await screen.findByRole("button", { name: "Add domain" }))
    const form = await tray("Add a domain")
    await user.type(form.getByRole("textbox", { name: "Domain" }), "api.example.com")
    expect(form.getByRole("button", { name: "Add domain" })).toBeDisabled()
    await user.click(form.getByRole("combobox", { name: "App" }))
    await user.click(await screen.findByRole("option", { name: "api" }))
    await user.click(form.getByRole("button", { name: "Add domain" }))
    expect(create).toHaveBeenCalledWith("shop", "production", { domain_name: "api.example.com", service_id: "api" })
  })

  it("moves a domain to another app", async () => {
    mockServer({ domains: [domain("1", "shop.example.com", "web")] })
    const update = vi.spyOn(api, "updateDomain").mockResolvedValue({} as Awaited<ReturnType<typeof api.updateDomain>>)
    const user = open("production/domains")
    await user.click(await screen.findByRole("button", { name: "Edit shop.example.com" }))
    const form = await tray("Edit shop.example.com")
    expect(form.getByRole("button", { name: "Save domain" })).toBeDisabled()
    await user.click(form.getByRole("combobox", { name: "App" }))
    await user.click(await screen.findByRole("option", { name: "api" }))
    await user.click(form.getByRole("button", { name: "Save domain" }))
    expect(update).toHaveBeenCalledWith("shop", "production", "1", { domain_name: "shop.example.com", service_id: "api" })
  })

  it("offers only apps that run there, and does not ask when there is one", async () => {
    mockServer()
    const user = open("staging/domains")
    await user.click(await screen.findByRole("button", { name: "Add domain" }))
    expect(screen.queryByRole("combobox", { name: "App" })).not.toBeInTheDocument()
  })

  it("has no button when there is no app to open", async () => {
    mockServer({ services: [] })
    open("production/domains")
    expect(await screen.findByText(/No app runs in Production/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Add domain" })).not.toBeInTheDocument()
  })
})

describe("project variables", () => {
  it("saves a value for every app", async () => {
    mockServer()
    const save = vi.spyOn(api, "upsertEnvironmentVariable").mockResolvedValue({ variable: variable("MAIL_FROM") })
    const user = open("production/variables")
    await user.click(await screen.findByRole("button", { name: "Add variable" }))
    await user.type(screen.getByRole("textbox", { name: "Name" }), "mail_from")
    await user.type(screen.getByRole("textbox", { name: "Value" }), "a@example.com")
    await user.click(screen.getByRole("button", { name: "Save variable" }))
    // Without an app in it. With one, only that app gets the value.
    expect(save).toHaveBeenCalledWith("shop", "production", { key: "MAIL_FROM", value: "a@example.com" })
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Name" })).not.toBeInTheDocument())
    expect(screen.getByText(/An app that sets the same name uses its own value/)).toBeInTheDocument()
  })

  it("asks first before it deletes", async () => {
    mockServer({ variables: [variable("API_KEY")] })
    const remove = vi.spyOn(api, "deleteEnvironmentVariable").mockResolvedValue({ status: "deleted" })
    const user = open("production/variables")
    await user.click(await screen.findByRole("button", { name: "Delete API_KEY" }))
    expect(remove).not.toHaveBeenCalled()
    await confirm(user, "Delete")
    expect(remove).toHaveBeenCalledWith("shop", "production", "API_KEY")
  })
})

describe("project settings", () => {
  it("saves the name, and needs one", async () => {
    mockServer()
    const update = vi.spyOn(api, "updateApplication").mockResolvedValue({ application: shop })
    const user = open("settings")
    const details = await tray("Details")
    const name = details.getByRole("textbox", { name: "Name" })
    expect(details.getByRole("button", { name: "Save" })).toBeDisabled()
    await user.clear(name)
    expect(details.getByRole("button", { name: "Save" })).toBeDisabled()
    await user.type(name, "Store")
    await user.click(details.getByRole("button", { name: "Save" }))
    expect(update).toHaveBeenCalledWith("shop", { name: "Store", description: "The online shop" })
  })

  it("renames only the environment that changed, and refuses the same name twice", async () => {
    mockServer()
    const update = vi.spyOn(api, "updateEnvironment").mockResolvedValue({ status: "ok", environment: environments[1] })
    const user = open("settings")
    const names = await tray("Environments")
    const staging = names.getByRole("textbox", { name: "The test environment" })
    await user.clear(staging)
    await user.type(staging, "production")
    expect(names.getByRole("button", { name: "Save" })).toBeDisabled()
    await user.clear(staging)
    await user.type(staging, "Preview")
    await user.click(names.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(update).toHaveBeenCalledOnce())
    expect(update).toHaveBeenCalledWith("shop", "staging", { name: "Preview" })
  })

  it("says that apps still run in an archive, and restores it", async () => {
    mockServer({ archived: true })
    const update = vi.spyOn(api, "updateApplication").mockResolvedValue({ application: shop })
    const user = open("settings")
    expect(await screen.findByText(/Its apps still run/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Restore project" }))
    expect(update).toHaveBeenCalledWith("shop", { archived: false })
  })

  it("deletes the project after you type its name", async () => {
    mockServer()
    const remove = vi.spyOn(api, "deleteApplication").mockResolvedValue({ status: "deleted" } as Awaited<ReturnType<typeof api.deleteApplication>>)
    const user = open("settings")
    await user.click(await screen.findByRole("button", { name: "Delete project" }))
    const dialog = within(await screen.findByRole("alertdialog"))
    expect(dialog.getByText(/web, api stop in Production and Staging/)).toBeInTheDocument()
    expect(dialog.getByRole("button", { name: "Delete project" })).toBeDisabled()
    await user.type(dialog.getByRole("textbox"), "Shop")
    await user.click(dialog.getByRole("button", { name: "Delete project" }))
    expect(remove).toHaveBeenCalledWith("shop")
    await waitFor(() => expect(address()).toBe("/projects"))
  })

  it("names the databases that must go first, because the server refuses", async () => {
    mockServer({ services: [service("web"), service("orders", "database")] })
    open("settings")
    const remove = await tray("Delete")
    expect(remove.getByRole("link", { name: "orders" })).toHaveAttribute("href", "/projects/shop/services/orders/settings")
    expect(remove.getByRole("button", { name: "Delete project" })).toBeDisabled()
  })

  it("says when the project is gone", async () => {
    mockServer()
    vi.mocked(api.application).mockRejectedValue(new APIError(404, "application_not_found"))
    open("settings")
    expect(await screen.findByText("This project does not exist any more.")).toBeInTheDocument()
  })
})
