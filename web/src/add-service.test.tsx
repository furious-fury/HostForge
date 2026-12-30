import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, describe, expect, it, vi } from "vitest"

import { api, APIError, type DeploymentDTO, type ComposeDTO, type GitHubInstallationDTO, type ServiceDTO, type SettingsDTO } from "@/api"
import ApplicationsApp from "@/applications-app"
import { ThemeProvider } from "@/theme-provider"
import { ToastProvider } from "@/toast-provider"

const times = { created_at: "2026-07-01T00:00:00Z", updated_at: "2026-07-01T00:00:00Z" }
const application = { id: "shop", name: "Shop", description: "", archived: false, ...times }
const environments = (["Production", "Staging"] as const).map((name) => ({ id: name.toLowerCase(), application_id: "shop", name, slug: name.toLowerCase(), kind: name.toLowerCase() as "production" | "staging", ...times }))
const service = (name: string) => ({ id: name, application_id: "shop", service_type: "application", name, repo_url: "https://github.com/acme/store.git", github_installation_id: 7, internal_port: 3000, ...times }) as ServiceDTO
const deployment = { id: "first", status: "QUEUED", service_id: "store", environment_id: "staging", ...times } as DeploymentDTO
const acme: GitHubInstallationDTO = { installation_id: 7, account_login: "acme", account_type: "Organization", repo_selection: "all", suspended: false }

type Setup = { configured?: boolean; installations?: GitHubInstallationDTO[]; services?: ServiceDTO[]; compose?: Partial<ComposeDTO> }

function mockServer({ configured = true, installations = [acme], services = [], compose = {} }: Setup = {}) {
  vi.spyOn(api, "compose").mockResolvedValue({ compose: { file: "", parts: [], public_part: "", needs: [], problems: [], ...compose } })
  vi.spyOn(api, "applications").mockResolvedValue({ applications: [application] })
  vi.spyOn(api, "application").mockResolvedValue({ application, environments, services, service_bindings: {}, database_instances: {} })
  vi.spyOn(api, "service").mockImplementation(async (id) => ({ service: service(id), bindings: [], environment_states: [] }))
  vi.spyOn(api, "deployments").mockResolvedValue({ deployments: [], next_cursor: "" })
  vi.spyOn(api, "deployment").mockResolvedValue({ deployment })
  vi.spyOn(api, "systemStatus").mockResolvedValue({ version: "v1", checks: [] })
  vi.spyOn(api, "settings").mockResolvedValue({ dns: { server_ipv4: "203.0.113.7" } } as SettingsDTO)
  vi.spyOn(api, "githubApp").mockResolvedValue({ app: { configured, slug: configured ? "hostforge-acme" : undefined } })
  vi.spyOn(api, "githubInstallations").mockResolvedValue({ installations })
  vi.spyOn(api, "githubRepositories").mockImplementation(async (id) => ({ repositories: [{ id: 1, full_name: id === 7 ? "acme/store" : "home/blog", private: true, default_branch: "main", clone_url: "https://github.com/acme/store.git" }] }))
  vi.spyOn(api, "repositoryBranches").mockResolvedValue({ branches: ["dev", "main"], default_branch: "main" })
  return {
    create: vi.spyOn(api, "createService").mockResolvedValue({ service: service("store") }),
    variable: vi.spyOn(api, "upsertEnvironmentVariable").mockResolvedValue({} as Awaited<ReturnType<typeof api.upsertEnvironmentVariable>>),
    deploy: vi.spyOn(api, "deploy").mockResolvedValue({ deployment }),
  }
}

function Address() {
  const { pathname, search } = useLocation()
  return <output data-testid="address">{pathname + search}</output>
}
const address = () => screen.getByTestId("address").textContent

function open(query = "?environment=staging&type=app") {
  render(
    <MemoryRouter initialEntries={[`/projects/shop/services/new${query}`]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ThemeProvider><ToastProvider><ApplicationsApp /><Address /></ToastProvider></ThemeProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  return userEvent.setup()
}
type User = ReturnType<typeof userEvent.setup>
const pick = async (user: User, picker: string, option: string) => {
  await user.click(await screen.findByRole("combobox", { name: picker }))
  await user.click(await screen.findByRole("option", { name: option }))
}
const chooseStore = async (user: User, compose = false) => {
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Repository" })).toBeEnabled())
  await pick(user, "Repository", "acme/store")
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Branch" })).toHaveTextContent("main"))
  if (compose) await pick(user, "Build type", "Docker Compose")
}

afterEach(() => vi.restoreAllMocks())

describe("the choice", () => {
  it("offers an app or a database, and nothing that does not exist yet", async () => {
    mockServer()
    const user = open("?environment=staging")
    expect(await screen.findByRole("link", { name: /^Database.*PostgreSQL/ })).toHaveAttribute("href", "/projects/shop/services/new?environment=staging&type=database")
    expect(screen.queryByText(/cron|planned/i)).not.toBeInTheDocument()
    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent(/^ProjectsShopAdd a service$/)
    await user.click(screen.getByRole("link", { name: /^App/ }))
    expect(await screen.findByRole("heading", { name: "Add an app" })).toBeInTheDocument()
  })
})

describe("GitHub", () => {
  it("asks to connect it first", async () => {
    mockServer({ configured: false, installations: [] })
    open()
    expect(await screen.findByRole("link", { name: "Connect GitHub" })).toHaveAttribute("href", "/setup")
  })

  it("asks for repositories, and finds them after a new check", async () => {
    mockServer({ installations: [] })
    const sync = vi.spyOn(api, "syncGitHubInstallations").mockImplementation(async () => {
      vi.mocked(api.githubInstallations).mockResolvedValue({ installations: [acme] })
      return { installations: [acme] }
    })
    const user = open()
    expect(await screen.findByRole("link", { name: "Choose repositories on GitHub" })).toHaveAttribute("href", "https://github.com/apps/hostforge-acme/installations/new")
    await user.click(screen.getByRole("button", { name: "Check again" }))
    expect(await screen.findByRole("combobox", { name: "Repository" })).toBeInTheDocument()
    expect(sync).toHaveBeenCalledOnce()
  })

  it("says when GitHub paused the access", async () => {
    mockServer({ installations: [{ ...acme, suspended: true }] })
    open()
    expect(await screen.findByText(/GitHub paused the access/)).toBeInTheDocument()
  })

  it("shows the account only when there is a choice, and starts again after a change", async () => {
    mockServer({ installations: [acme, { ...acme, installation_id: 8, account_login: "home" }] })
    const user = open()
    await chooseStore(user)
    await pick(user, "GitHub account", "home")
    expect(screen.getByRole("combobox", { name: "Repository" })).not.toHaveTextContent("acme/store")
    expect(screen.getByRole("button", { name: "Deploy to Staging" })).toBeDisabled()
  })
})

const part = (name: string, image = "", more = {}) => ({ name, image, keeps: [], ports: [], ends: false, ...more })
const shop: Partial<ComposeDTO> = { file: "docker-compose.yml", parts: [part("db", "postgres:17", { keeps: ["/var/lib/postgresql/data"] }), part("api", "", { ports: [9000] }), part("web", "", { ports: [4000], keeps: ["/uploads"] })], public_part: "web" }

describe("an app with Docker Compose", () => {
  it("shows what will run, and deploys the chosen part", async () => {
    const { create } = mockServer({ compose: shop })
    const user = open()
    await chooseStore(user, true)
    await screen.findByText("3 parts")
    const tray = screen.getByRole("region", { name: "What will run" })
    expect(within(tray).getAllByRole("row").map((row) => row.textContent)).toEqual(["PartComes fromFiles to keep", expect.stringContaining("postgres:17"), expect.stringMatching(/^api.*Your code.*None$/), expect.stringMatching(/^web.*Your code.*\/uploads$/)])
    expect(tray).toHaveTextContent("HostForge does not back up db.")
    const port = within(tray).getByRole("textbox", { name: "Port" })
    expect(port).toHaveValue("4000")
    await user.clear(port)
    expect(port).toHaveValue("")

    await pick(user, "Which part gets the address?", "api")
    expect(within(tray).getByRole("textbox", { name: "Port" })).toHaveValue("9000")
    await user.click(screen.getByRole("button", { name: "Deploy to Staging" }))
    await waitFor(() => expect(create).toHaveBeenCalledWith("shop", expect.objectContaining({ runtime: "compose", public_part: "api", internal_port: 9000 })))
  })

  it("never chooses it for you, even when the repository has a Compose file", async () => {
    const { create } = mockServer({ compose: shop })
    const user = open()
    await chooseStore(user)
    expect(screen.getByRole("combobox", { name: "Build type" })).toHaveTextContent("Automatic")
    expect(api.compose).not.toHaveBeenCalled()
    expect(screen.queryByRole("region", { name: "What will run" })).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Deploy to Staging" }))
    await waitFor(() => expect(create).toHaveBeenCalledWith("shop", expect.objectContaining({ runtime: "auto", public_part: "", internal_port: 3000 })))
  })

  it("says when the branch has no Compose file, and uses the folder and file that you type", async () => {
    mockServer()
    const user = open()
    const create = vi.mocked(api.createService)
    await chooseStore(user, true)
    expect(await screen.findByRole("alert")).toHaveTextContent("No Compose file in the top folder of main")
    expect(screen.getByRole("button", { name: "Deploy to Staging" })).toBeDisabled()
    vi.mocked(api.compose).mockResolvedValue({ compose: { ...shop, needs: [], problems: [] } as ComposeDTO })
    await user.type(screen.getByRole("textbox", { name: "Root folder" }), "shop")
    const file = screen.getByRole("textbox", { name: "Compose file" })
    await user.type(file, "../prod.yml")
    expect(screen.getByText("Use a .yml or .yaml file inside the root folder.")).toBeInTheDocument()
    await user.clear(file)
    await user.type(file, "ops/prod.yml")
    await waitFor(() => expect(screen.getByRole("button", { name: "Deploy to Staging" })).toBeEnabled())
    expect(api.compose).toHaveBeenLastCalledWith(expect.objectContaining({ folder: "shop", file: "ops/prod.yml" }), expect.anything())
    await user.click(screen.getByRole("button", { name: "Deploy to Staging" }))
    await waitFor(() => expect(create).toHaveBeenCalledWith("shop", expect.objectContaining({ root_directory: "shop", compose_file: "ops/prod.yml" })))
  })

  it("does not deploy when GitHub did not send the file", async () => {
    mockServer()
    vi.mocked(api.compose).mockRejectedValue(new APIError(502, "compose_file_read_failed"))
    const user = open()
    await chooseStore(user, true)
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Deploy to Staging" })).toBeDisabled()
  })

  it("names the lines to change in a file that is not safe, and checks it again", async () => {
    mockServer({ compose: { file: "compose.yaml", problems: [{ line: 4, part: "web", message: "HostForge does not run a part with full control of the server." }] } })
    const user = open()
    await chooseStore(user, true)
    expect(await screen.findByRole("alert")).toHaveTextContent("HostForge cannot run compose.yamlLine 4, web: HostForge does not run a part")
    expect(screen.getByRole("button", { name: "Deploy to Staging" })).toBeDisabled()
    vi.mocked(api.compose).mockResolvedValue({ compose: { ...shop, needs: [], problems: [] } as ComposeDTO })
    await user.click(screen.getByRole("button", { name: "Check again" }))
    expect(await screen.findByRole("region", { name: "What will run" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Deploy to Staging" })).toBeEnabled()
  })

  it("asks for the variables that the file needs, until you add them", async () => {
    mockServer({ compose: { ...shop, needs: ["SECRET"] } })
    const user = open()
    await chooseStore(user, true)
    expect(await screen.findByRole("alert")).toHaveTextContent("The file needs a variableAdd SECRET below.")
    await user.type(screen.getByRole("textbox", { name: "Lines" }), "SECRET=x")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })
})

describe("the first deploy", () => {
  it("needs only a repository, saves the variables first and opens the deployment", async () => {
    const { create, variable, deploy } = mockServer()
    const user = open()
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Repository" })).toBeEnabled())
    // One account is not a choice, and nothing deploys before you choose the code.
    expect(screen.queryByRole("combobox", { name: "GitHub account" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Deploy to Staging" })).toBeDisabled()

    await chooseStore(user)
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("store")
    await user.type(screen.getByRole("textbox", { name: "Lines" }), "API_KEY=secret")
    await user.click(screen.getByRole("button", { name: "Deploy to Staging" }))

    await waitFor(() => expect(address()).toBe("/projects/shop/staging/store/deployments/first"))
    expect(create).toHaveBeenCalledWith("shop", { name: "store", repo_url: "https://github.com/acme/store.git", github_installation_id: 7, environment_id: "staging", branch: "main", auto_deploy: true, root_directory: "", runtime: "auto", internal_port: 3000, install_cmd: "", build_cmd: "", start_cmd: "", pre_deploy_command: "", health_check_path: "/", public_part: "", compose_file: "" })
    expect(variable).toHaveBeenCalledWith("shop", "staging", { key: "API_KEY", value: "secret", service_id: "store" })
    expect(variable.mock.invocationCallOrder[0]).toBeLessThan(deploy.mock.invocationCallOrder[0])
    expect(deploy).toHaveBeenCalledWith("store", "staging")
  })

  it("does not deploy when a variable is not saved, and names it", async () => {
    const { create, variable, deploy } = mockServer()
    variable.mockRejectedValueOnce(new Error("down"))
    const user = open()
    await chooseStore(user)
    await user.type(screen.getByRole("textbox", { name: "Lines" }), "API_KEY=secret{Enter}MODE=live")
    await user.click(screen.getByRole("button", { name: "Deploy to Staging" }))
    expect(await screen.findByText("store is added, but not deployed. Add these variables again: API_KEY.")).toBeInTheDocument()
    await waitFor(() => expect(address()).toBe("/projects/shop/staging/store/variables"))
    expect(create).toHaveBeenCalledOnce()
    expect(deploy).not.toHaveBeenCalled()
  })

  it("opens the app when the deploy does not start, so nobody adds it twice", async () => {
    const { create, deploy } = mockServer()
    deploy.mockRejectedValue(new APIError(503, "docker_unavailable"))
    const user = open()
    await chooseStore(user)
    await user.click(screen.getByRole("button", { name: "Deploy to Staging" }))
    expect(await screen.findByText(/store is added, but the deploy did not start/)).toBeInTheDocument()
    await waitFor(() => expect(address()).toBe("/projects/shop/staging/store"))
    expect(create).toHaveBeenCalledOnce()
  })

  it("keeps the form when the server refuses the app", async () => {
    const { create } = mockServer()
    create.mockRejectedValue(new APIError(409, "duplicate_service"))
    const user = open()
    await chooseStore(user)
    await user.click(screen.getByRole("button", { name: "Deploy to Staging" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("This project already has a service with this name.")
    expect(screen.getByRole("combobox", { name: "Repository" })).toHaveTextContent("acme/store")
  })

  it("stops a name that is taken and a wrong line before it sends anything", async () => {
    mockServer({ services: [service("Store")] })
    const user = open()
    await chooseStore(user)
    expect(screen.getByText("This project already has a service with this name.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Deploy to Staging" })).toBeDisabled()
    await user.type(screen.getByRole("textbox", { name: "Name" }), "-api")
    expect(screen.getByRole("button", { name: "Deploy to Staging" })).toBeEnabled()
    await user.type(screen.getByRole("textbox", { name: "Lines" }), "no value here")
    expect(screen.getByRole("button", { name: "Deploy to Staging" })).toBeDisabled()
  })

  it("folds the build settings away, and keeps a wrong one in sight", async () => {
    mockServer()
    const user = open()
    const build = within(await screen.findByRole("region", { name: "Build and run" }))
    expect(build.queryByRole("textbox")).not.toBeInTheDocument()
    await user.click(build.getByRole("button", { name: "Change" }))
    await user.type(build.getByRole("textbox", { name: "Port" }), "0")
    await user.click(build.getByRole("button", { name: "Close" }))
    expect(build.getByRole("textbox", { name: "Port" })).toHaveAccessibleDescription("Use a number from 1 to 65535.")
  })
})
