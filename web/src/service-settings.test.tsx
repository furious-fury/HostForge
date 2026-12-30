import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, APIError, type DeploymentDTO, type DNSGuidanceDTO, type DomainDTO, type EnvironmentVariableDTO, type ServiceDTO, type StorageFolderDTO } from "@/api"
import ApplicationsApp from "@/applications-app"
import { dnsName, domainName } from "@/lib/domains"
import { ThemeProvider } from "@/theme-provider"
import { ToastProvider } from "@/toast-provider"

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const times = { created_at: minutesAgo(9000), updated_at: minutesAgo(9000) }
const application = { id: "shop", name: "Shop", description: "", archived: false, ...times }
const environments = (["Production", "Staging"] as const).map((name) => ({ id: name.toLowerCase(), application_id: "shop", name, slug: name.toLowerCase(), kind: name.toLowerCase() as "production" | "staging", ...times }))
const web = { id: "web", application_id: "shop", service_type: "application", name: "web", repo_url: "https://github.com/acme/shop.git", github_installation_id: 7, runtime: "auto", root_directory: "", install_cmd: "", build_cmd: "npm run build", start_cmd: "", internal_port: 3000, health_check_path: "/up", ...times } as ServiceDTO
const database = { ...web, id: "db", service_type: "database", name: "orders-db" } as ServiceDTO
const live = { id: "live", status: "SUCCESS", service_id: "web", environment_id: "production", application_id: "shop", branch: "main", trigger: "webhook", commit_hash: "abc1234567", is_active: true, created_at: minutesAgo(60), updated_at: minutesAgo(59) } as DeploymentDTO

const variable = (id: string, key: string, last4: string, minutes: number, serviceID = "web"): EnvironmentVariableDTO => ({ id, application_id: "shop", environment_id: "production", service_id: serviceID, key, value_last4: last4, created_at: minutesAgo(minutes), updated_at: minutesAgo(minutes) })
const domain = (id: string, name: string, more: Partial<DomainDTO> = {}): DomainDTO => ({ id, application_id: "shop", environment_id: "production", service_id: "web", domain_name: name, url: `https://${name}`, kind: "custom", ssl_status: "ACTIVE", publish_state: "published", ...times, ...more })

type Setup = {
  own?: EnvironmentVariableDTO[]
  shared?: EnvironmentVariableDTO[]
  replaces?: boolean
  connected?: boolean
  domains?: DomainDTO[]
  checks?: DNSGuidanceDTO["checks"]
  folders?: StorageFolderDTO[]
  /** A deploy runs, and it stopped the old version. */
  updating?: boolean
  service?: Partial<ServiceDTO>
}

function mockServer({ own = [], shared = [], replaces = false, connected = true, domains = [], checks = [], folders = [], updating = false, service = {} }: Setup = {}) {
  const app = { ...web, ...service }
  const binding = (environmentID: string, branch: string, active: string) => ({ service_id: "web", environment_id: environmentID, branch, auto_deploy: true, active_deployment_id: active, desired_state: "running" as const, ...times })
  const bindings = [binding("production", "main", "live"), binding("staging", "", "")]
  vi.spyOn(api, "applications").mockResolvedValue({ applications: [application] })
  vi.spyOn(api, "application").mockResolvedValue({ application, environments, services: [app, database], service_bindings: { web: bindings }, database_instances: {} })
  vi.spyOn(api, "service").mockImplementation(async (id) => id === "db"
    ? { service: database, bindings: [], environment_states: [], database_bindings: { instance: connected ? [{ id: "link", database_instance_id: "instance", environment_id: "production", consumer_service_id: "web", variable_key: "DATABASE_URL", replace_existing: replaces }] : [] } }
    : { service: app, bindings, environment_states: [{ ...bindings[0], active_deployment: live, ...(updating && { current_container: { id: "c", docker_container_id: "d", internal_port: 3000, host_port: 20000, status: "RUNNING", updated_at: times.updated_at, runtime: { state: "stopped" as const, restarts: 0 } } }) }] })
  vi.spyOn(api, "deployments").mockImplementation(async (filter = {}) => ({ deployments: filter.environmentID === "staging" ? [] : updating ? [{ ...live, id: "new", status: "BUILDING", is_active: false, created_at: minutesAgo(1) }, live] : [live], next_cursor: "" }))
  vi.spyOn(api, "environmentVariables").mockImplementation(async (_, __, serviceID) => ({ variables: serviceID ? own : shared }))
  vi.spyOn(api, "domains").mockImplementation(async (_, __, ___, ____, checkDNS) => ({ domains, dns_guidance: { ipv4: "203.0.113.7", ipv4_source: "detected", ipv6_source: "omitted", records: [], checks: checkDNS ? checks : undefined } }))
  vi.spyOn(api, "repositoryBranches").mockResolvedValue({ branches: ["main", "next"], default_branch: "main" })
  vi.spyOn(api, "serviceStorage").mockResolvedValue({ folders })
  vi.spyOn(api, "hostSnapshot").mockResolvedValue({ supported: false })
  vi.spyOn(api, "systemStatus").mockResolvedValue({ version: "v1", checks: [] })
}

function open(tab: string, environment = "production") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<MemoryRouter initialEntries={[`/projects/shop/${environment}/web/${tab}`]}><QueryClientProvider client={client}><ThemeProvider><ToastProvider><ApplicationsApp /></ToastProvider></ThemeProvider></QueryClientProvider></MemoryRouter>)
  return userEvent.setup()
}
const rowsOf = async (name: string) => within(await screen.findByRole("table", { name })).getAllByRole("row").slice(1)
const confirm = async (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name }))

beforeEach(() => mockServer())
afterEach(() => vi.restoreAllMocks())

describe("variables", () => {
  it("shows where each value comes from, and which one wins", async () => {
    mockServer({ own: [variable("1", "NODE_ENV", "tion", 9000), variable("2", "DEBUG", "1", 9000)], shared: [variable("3", "NODE_ENV", "ment", 9000, "")] })
    open("variables")
    const rows = await rowsOf("Variables")
    expect(rows).toHaveLength(4)
    expect(rows[0]).toHaveTextContent(/DATABASE_URL.*Private address.*orders-db.*By HostForge/)
    // Four characters or fewer are the whole value, so they stay hidden.
    expect(rows[1]).toHaveTextContent(/DEBUG.*Short value.*This app/)
    expect(rows[2]).toHaveTextContent(/NODE_ENV.*Ends in tion.*This app/)
    expect(rows[2]).not.toHaveTextContent("Not used")
    expect(rows[3]).toHaveTextContent(/NODE_ENV.*Ends in ment.*Shared.*Not used: this app sets it/)
    expect(within(rows[3]).queryByRole("button")).not.toBeInTheDocument()
    expect(within(rows[3]).getByRole("link", { name: "Change NODE_ENV" })).toHaveAttribute("href", "/projects/shop/production/variables")
    expect(screen.queryByText("Deploy to use the new variables")).not.toBeInTheDocument()
  })

  it("adds a value for this app only", async () => {
    const save = vi.spyOn(api, "upsertEnvironmentVariable").mockResolvedValue({ variable: variable("1", "API_KEY", "cret", 0) })
    const user = open("variables")
    await user.click(await screen.findByRole("button", { name: "Add variable" }))
    await user.type(screen.getByLabelText("Name"), "port")
    expect(screen.getByLabelText("Name")).toHaveAccessibleDescription("PORT is managed by HostForge.")
    await user.clear(screen.getByLabelText("Name"))
    await user.type(screen.getByLabelText("Name"), "api-key")
    await user.type(screen.getByLabelText("Value"), "secret")
    await user.click(screen.getByRole("button", { name: "Save variable" }))
    expect(save).toHaveBeenCalledWith("shop", "production", { key: "API_KEY", value: "secret", service_id: "web" })
    expect(await screen.findByText("API_KEY saved.")).toBeInTheDocument()
    expect(screen.queryByLabelText("Value")).not.toBeInTheDocument()
  })

  it("asks for a deploy when a value is newer than the running app", async () => {
    mockServer({ own: [variable("1", "API_KEY", "cret", 5)] })
    open("variables")
    expect(await screen.findByText("Deploy to use the new variables")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Deploy now" })).toBeInTheDocument()
  })

  it("asks first before it deletes, then asks for a deploy", async () => {
    mockServer({ own: [variable("1", "API_KEY", "cret", 9000)] })
    const remove = vi.spyOn(api, "deleteEnvironmentVariable").mockResolvedValue({ status: "deleted" })
    const user = open("variables")
    await user.click(await screen.findByRole("button", { name: "Delete API_KEY" }))
    expect(remove).not.toHaveBeenCalled()
    await confirm(user, "Delete")
    expect(remove).toHaveBeenCalledWith("shop", "production", "1")
    expect(await screen.findByText("Deploy to use the new variables")).toBeInTheDocument()
  })

  it("checks every line of a .env file before it saves any", async () => {
    mockServer({ own: [variable("1", "API_KEY", "cret", 9000)] })
    const save = vi.spyOn(api, "upsertEnvironmentVariable").mockResolvedValueOnce({ variable: variable("1", "API_KEY", "w", 0) }).mockRejectedValueOnce(new Error("env_too_many_keys"))
    const user = open("variables")
    await user.click(await screen.findByRole("button", { name: "Import .env" }))
    const lines = screen.getByLabelText("Lines")
    await user.type(lines, "API_KEY=new\nnonsense")
    expect(screen.getByText("Line 2: expected KEY=VALUE.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Save variable" })).toBeDisabled()

    await user.clear(lines)
    await user.type(lines, "API_KEY=new\nMAIL=a")
    expect(screen.getByText("2 variables are ready. This replaces API_KEY.")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save 2 variables" }))
    expect(save).toHaveBeenCalledTimes(2)
    expect(await screen.findByText(/Not everything is saved\. MAIL: This app has the most variables/)).toBeInTheDocument()
  })

  it("warns when a database and a variable set the same name", async () => {
    mockServer({ own: [variable("1", "DATABASE_URL", "/app", 9000)] })
    open("variables")
    expect(await screen.findByText("DATABASE_URL is set twice")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Open orders-db" })).toHaveAttribute("href", "/projects/shop/production/db/settings")
  })
})

describe("domains", () => {
  const free = domain("free", "web.203-0-113-7.sslip.io", { kind: "platform", url: "http://web.203-0-113-7.sslip.io", ssl_status: "PENDING" })

  it("keeps the route and the certificate apart, and marks the free address", async () => {
    mockServer({
      domains: [domain("1", "shop.example.com"), domain("2", "new.example.com", { ssl_status: "ERROR", last_cert_message: "no valid A records" }), free],
      checks: [{ hostname: "shop.example.com", status: "ok", resolved_ipv4: ["203.0.113.7"] }, { hostname: "new.example.com", status: "pending", resolved_ipv4: ["198.51.100.20"] }],
    })
    open("domains")
    const rows = await rowsOf("Domains")
    expect(rows[0]).toHaveTextContent(/shop\.example\.com.*Yes.*Active/)
    expect(rows[1]).toHaveTextContent(/new\.example\.com.*Yes.*Failed/)
    expect(rows[2]).toHaveTextContent(/Free address.*Yes.*Waiting.*Made by HostForge/)
    expect(within(rows[2]).queryByRole("button", { name: /Delete/ })).not.toBeInTheDocument()
    expect(screen.getByText(/uses HTTP until its certificate/)).toBeInTheDocument()

    const records = await rowsOf("DNS records")
    expect(records).toHaveLength(2)
    await waitFor(() => expect(records[0]).toHaveTextContent(/shop.*203\.0\.113\.7.*Points here/))
    expect(records[1]).toHaveTextContent(/Points elsewhere198\.51\.100\.20/)
    expect(screen.getByRole("alert")).toHaveTextContent(/new\.example\.com has no certificate.*no valid A records.*Change the record below/)
  })

  it("shows the DNS record while you add a domain", async () => {
    const create = vi.spyOn(api, "createDomain").mockRejectedValueOnce(new Error("duplicate_domain")).mockResolvedValue({ status: "created" })
    const user = open("domains")
    await user.click(await screen.findByRole("button", { name: "Add domain" }))
    await user.type(screen.getByLabelText("Domain"), "https://Shop.example.com/")
    expect(screen.getByText("Create this DNS record where you manage example.com:")).toBeInTheDocument()
    expect(screen.getByText("203.0.113.7")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Add domain" }))
    expect(create).toHaveBeenCalledWith("shop", "production", { domain_name: "shop.example.com", service_id: "web" })
    expect(await screen.findByText("HostForge already uses this domain for an app.")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Add domain" }))
    expect(await screen.findByText(/shop\.example\.com saved/)).toBeInTheDocument()
  })

  it("edits a domain, and asks first before it deletes one", async () => {
    mockServer({ domains: [domain("1", "shop.example.com")] })
    const update = vi.spyOn(api, "updateDomain").mockResolvedValue({ status: "ok" })
    const remove = vi.spyOn(api, "deleteDomain").mockResolvedValue({ status: "deleted" })
    const user = open("domains")
    await user.click(await screen.findByRole("button", { name: "Edit shop.example.com" }))
    await user.clear(screen.getByLabelText("Domain"))
    await user.type(screen.getByLabelText("Domain"), "store.example.com")
    await user.click(screen.getByRole("button", { name: "Save domain" }))
    expect(update).toHaveBeenCalledWith("shop", "production", "1", { domain_name: "store.example.com", service_id: "web" })

    await user.click(screen.getByRole("button", { name: "Delete shop.example.com" }))
    expect(remove).not.toHaveBeenCalled()
    await confirm(user, "Delete")
    expect(remove).toHaveBeenCalledWith("shop", "production", "1")
  })

  it("reads a pasted address and names its record", () => {
    expect(domainName(" https://Shop.Example.com:443/cart?x=1 ")).toBe("shop.example.com")
    expect(dnsName("shop.eu.example.com")).toBe("shop.eu")
    expect(dnsName("example.com")).toBe("@")
  })
})

describe("settings", () => {
  it("shows the open tab when the row is wider than a phone", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) { return this.getAttribute("aria-current") ? 600 : 0 })
    open("settings")
    const tabs = await screen.findByRole("navigation", { name: "Service navigation" })
    expect(tabs.scrollLeft).toBe(600)
  })

  it("saves only what changed, then asks for a deploy", async () => {
    const update = vi.spyOn(api, "updateService").mockResolvedValue({ service: web })
    const user = open("settings")
    const port = await screen.findByLabelText("Port")
    await user.clear(port)
    await user.type(port, "0")
    expect(port).toHaveAccessibleDescription("Use a number from 1 to 65535.")
    await user.clear(port)
    // Empty means the default, 3000.
    expect(port).not.toHaveAccessibleDescription("Use a number from 1 to 65535.")
    await user.type(port, "8080")
    await user.clear(screen.getByLabelText("Build command"))
    const form = port.closest("form")!
    await user.click(within(form).getByRole("button", { name: "Save" }))
    expect(update).toHaveBeenCalledWith("web", { internal_port: 8080, build_cmd: "" })
    expect(await screen.findByText("Deploy to use the new settings")).toBeInTheDocument()
  })

  it("saves the command before each deploy", async () => {
    const update = vi.spyOn(api, "updateService").mockResolvedValue({ service: web })
    const user = open("settings")
    const command = await screen.findByRole("textbox", { name: "Command before each deploy" })
    expect(command).toHaveValue("")
    await user.type(command, " npm run migrate ")
    await user.click(within(command.closest("form")!).getByRole("button", { name: "Save" }))
    expect(update).toHaveBeenCalledWith("web", { pre_deploy_command: "npm run migrate" })
  })

  it("does not ask for a deploy after a new name", async () => {
    vi.spyOn(api, "updateService").mockResolvedValue({ service: web })
    const user = open("settings")
    const name = await screen.findByLabelText("Name")
    await user.type(name, "site")
    await user.click(within(name.closest("form")!).getByRole("button", { name: "Save" }))
    expect(await screen.findByText("Settings saved.")).toBeInTheDocument()
    expect(screen.queryByText("Deploy to use the new settings")).not.toBeInTheDocument()
  })

  it("changes automatic deploy for this environment only", async () => {
    const update = vi.spyOn(api, "updateServiceBinding").mockResolvedValue({ status: "ok" } as never)
    const user = open("settings")
    const automatic = await screen.findByRole("switch", { name: "Automatic deploy" })
    await user.click(automatic)
    await user.click(within(automatic.closest("form")!).getByRole("button", { name: "Save" }))
    expect(update).toHaveBeenCalledWith("web", "production", { branch: "main", auto_deploy: false })
  })

  it("lets you choose the first branch of an environment", async () => {
    const update = vi.spyOn(api, "updateServiceBinding").mockResolvedValue({ status: "ok" } as never)
    const user = open("settings", "staging")
    expect(await screen.findByRole("heading", { name: "Deploys in Staging" })).toBeInTheDocument()
    expect(screen.getByRole("switch", { name: "Automatic deploy" })).toBeDisabled()
    const choice = screen.getByRole("combobox", { name: "Branch" })
    await waitFor(() => expect(choice).toBeEnabled())
    await user.click(choice)
    await user.click(await screen.findByRole("option", { name: "next" }))
    await user.click(within(choice.closest("form")!).getByRole("button", { name: "Save" }))
    expect(update).toHaveBeenCalledWith("web", "staging", { branch: "next", auto_deploy: true })
  })

  it("adds a storage folder, then asks for a deploy", async () => {
    const add = vi.spyOn(api, "addServiceStorage").mockRejectedValueOnce(new APIError(422, "invalid_storage_path")).mockImplementation(async (_, path) => ({ folder: { id: "f", path } }))
    const user = open("settings")
    const field = await screen.findByLabelText("Folder to keep")
    expect(screen.getByRole("button", { name: "Add folder" })).toBeDisabled()
    await user.type(field, "/app")
    await user.click(screen.getByRole("button", { name: "Add folder" }))
    expect(field).toHaveAccessibleDescription(/Not \/app itself/)
    await user.clear(field)
    expect(field).not.toHaveAccessibleDescription(/Not \/app itself/)
    await user.type(field, " /data{Enter}")
    expect(add).toHaveBeenLastCalledWith("web", "/data")
    expect(await screen.findByText("/data added.")).toBeInTheDocument()
    expect(field).toHaveValue("")
    expect(screen.getByText("Deploy to use the new settings")).toBeInTheDocument()
  })

  it("changes the part that gets the address, with its port", async () => {
    const part = (name: string, port: number) => ({ name, image: "", keeps: [], ports: [port], ends: false })
    mockServer({ service: { runtime: "compose", public_part: "web" } })
    const compose = vi.spyOn(api, "compose").mockResolvedValue({ compose: { file: "compose.yaml", parts: [part("web", 3000), part("api", 9000)], public_part: "web", needs: [], problems: [] } })
    const update = vi.spyOn(api, "updateService").mockResolvedValue({ service: web })
    const user = open("settings")
    expect(await screen.findByRole("combobox", { name: "Build type" })).toHaveTextContent("Docker Compose")
    expect(screen.queryByRole("textbox", { name: "Start command" })).not.toBeInTheDocument()
    expect(screen.queryByRole("textbox", { name: "Command before each deploy" })).not.toBeInTheDocument()
    // The Compose file decides which files stay.
    expect(screen.queryByRole("button", { name: "Add folder" })).not.toBeInTheDocument()
    await waitFor(() => expect(compose).toHaveBeenCalledWith({ repoURL: web.repo_url, installationID: 7, branch: "main", folder: "", file: "" }, expect.anything()))
    await user.click(await screen.findByRole("combobox", { name: "Which part gets the address?" }))
    await user.click(await screen.findByRole("option", { name: "api" }))
    expect(screen.getByRole("textbox", { name: "Port" })).toHaveValue("9000")
    await user.click(within(screen.getByRole("region", { name: "Build and run" })).getByRole("button", { name: "Save" }))
    await waitFor(() => expect(update).toHaveBeenCalledWith("web", { public_part: "api", internal_port: 9000 }))
  })

  it("says when the branch has no Compose file", async () => {
    vi.spyOn(api, "compose").mockResolvedValue({ compose: { file: "", parts: [], public_part: "", needs: [], problems: [] } })
    const user = open("settings")
    await user.click(await screen.findByRole("combobox", { name: "Build type" }))
    await user.click(await screen.findByRole("option", { name: "Docker Compose" }))
    expect(await screen.findByText("main has no Compose file in this folder.")).toBeInTheDocument()
    await user.type(screen.getByRole("textbox", { name: "Compose file" }), "ops/prod.yml")
    expect(await screen.findByText("main has no file ops/prod.yml in this folder.")).toBeInTheDocument()
    await waitFor(() => expect(api.compose).toHaveBeenLastCalledWith(expect.objectContaining({ file: "ops/prod.yml" }), expect.anything()))
  })

  it("says how much each folder has, and asks for its name before the files go", async () => {
    const place = { service_id: "web", service_name: "web", application_id: "shop", application_name: "Shop", environment_id: "production", created_at: times.created_at }
    mockServer({ folders: [
      { ...place, id: "a", path: "/data", volumes: [{ environment_id: "production", environment_name: "Production", size_bytes: 1536 }, { environment_id: "staging", environment_name: "Staging" }] },
      { ...place, id: "b", path: "/uploads", volumes: [] },
    ] })
    const remove = vi.spyOn(api, "deleteServiceStorage").mockResolvedValue({ status: "deleted" })
    const user = open("settings")
    const rows = within(await screen.findByRole("list", { name: "Storage folders" })).getAllByRole("listitem")
    expect(rows[0]).toHaveTextContent("/dataProduction: 1.5 KB, Staging: size not known")
    expect(rows[1]).toHaveTextContent("/uploadsProduction: from the next deploy")

    await user.click(screen.getByRole("button", { name: "Remove /data from web" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent("deletes its files in Production and Staging")
    expect(within(dialog).getByRole("button", { name: "Remove folder" })).toBeDisabled()
    await user.type(within(dialog).getByRole("textbox"), "/data")
    await confirm(user, "Remove folder")
    expect(remove).toHaveBeenCalledWith("web", "a")

    await user.click(await screen.findByRole("button", { name: "Remove /uploads from web" }))
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("no files are lost")
    await confirm(user, "Remove folder")
    expect(remove).toHaveBeenLastCalledWith("web", "b")
  })

  it("shows an app that a deploy stopped as updating, not as down", async () => {
    mockServer({ updating: true })
    open("settings")
    expect(await screen.findByRole("button", { name: "Restart" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Stop" })).toBeDisabled()
    expect(screen.queryByText("Not running")).not.toBeInTheDocument()
  })

  it("names the databases and the variable each one fills", async () => {
    open("settings")
    expect(await screen.findByText("DATABASE_URL")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Change" })).toHaveAttribute("href", "/projects/shop/production/db/settings")
  })

  it("deletes the app only after you type its name", async () => {
    const remove = vi.spyOn(api, "deleteService").mockRejectedValue(new APIError(502, "delete_service_failed"))
    const user = open("settings")
    await user.click(await screen.findByRole("button", { name: "Delete app" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent("The app stops in Production and Staging.")
    expect(within(dialog).getByRole("button", { name: "Delete app" })).toBeDisabled()
    await user.type(within(dialog).getByRole("textbox"), "web")
    await confirm(user, "Delete app")
    expect(remove).toHaveBeenCalledWith("web")
    expect(await screen.findByText(/Could not delete web/)).toBeInTheDocument()
  })
})
