import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, describe, expect, it, vi } from "vitest"

import { api, APIError, type DeploymentDTO, type GitHubInstallationDTO, type ServiceDTO, type SettingsDTO } from "@/api"
import ApplicationsApp from "@/applications-app"
import { ThemeProvider } from "@/theme-provider"
import { ToastProvider } from "@/toast-provider"

const times = { created_at: "2026-07-01T00:00:00Z", updated_at: "2026-07-01T00:00:00Z" }
const application = { id: "shop", name: "Shop", description: "", archived: false, ...times }
const environments = (["Production", "Staging"] as const).map((name) => ({ id: name.toLowerCase(), application_id: "shop", name, slug: name.toLowerCase(), kind: name.toLowerCase() as "production" | "staging", ...times }))
const service = (name: string) => ({ id: name, application_id: "shop", service_type: "application", name, repo_url: "https://github.com/acme/store.git", github_installation_id: 7, internal_port: 3000, ...times }) as ServiceDTO
const deployment = { id: "first", status: "QUEUED", service_id: "store", environment_id: "staging", ...times } as DeploymentDTO
const acme: GitHubInstallationDTO = { installation_id: 7, account_login: "acme", account_type: "Organization", repo_selection: "all", suspended: false }

type Setup = { configured?: boolean; installations?: GitHubInstallationDTO[]; services?: ServiceDTO[] }

function mockServer({ configured = true, installations = [acme], services = [] }: Setup = {}) {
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
const chooseStore = async (user: User) => {
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Repository" })).toBeEnabled())
  await pick(user, "Repository", "acme/store")
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Branch" })).toHaveTextContent("main"))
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
    expect(await screen.findByRole("link", { name: "Connect GitHub" })).toHaveAttribute("href", "/onboarding")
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
    expect(create).toHaveBeenCalledWith("shop", { name: "store", repo_url: "https://github.com/acme/store.git", github_installation_id: 7, environment_id: "staging", branch: "main", auto_deploy: true, root_directory: "", runtime: "auto", internal_port: 3000, install_cmd: "", build_cmd: "", start_cmd: "", health_check_path: "/" })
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
