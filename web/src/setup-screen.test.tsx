import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { StrictMode } from "react"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, APIError, type DeploymentDTO, type GitHubInstallationDTO, type OnboardingDTO, type ServiceDTO } from "@/api"
import { goToGitHub } from "@/lib/github-sign-in"
import { SetupScreen } from "@/setup-screen"
import { ThemeProvider } from "@/theme-provider"
import { ToastProvider } from "@/toast-provider"

const free = "hostforge.203-0-113-9.sslip.io"
const fresh: OnboardingDTO = {
  bootstrap_enabled: true, bootstrap_public_ip: "203.0.113.9", bootstrap_https_port: 443, bootstrap_expires_at: "", github_app_complete: false,
  platform_domain: "", permanent_ingress_complete: false, bootstrap_complete: false, completed_at: "",
  address: "", address_set: false, free_address: free, finished: false,
}
/** A computer of a developer: no address to choose. */
const local = { ...fresh, address_set: true, free_address: "" }
const acme: GitHubInstallationDTO = { installation_id: 7, account_login: "acme", account_type: "User", repo_selection: "all", suspended: false }
const times = { created_at: "2026-07-01T00:00:00Z", updated_at: "2026-07-01T00:01:00Z" }
const deploy = (change: Partial<DeploymentDTO>) => ({ id: "d1", application_id: "p1", application_name: "Shop", service_id: "s1", service_name: "shop", environment_id: "prod", environment_name: "Production", status: "BUILDING", branch: "main", commit_hash: "abcdef123", ...times, ...change }) as DeploymentDTO

// A test cannot leave the page.
vi.mock("@/lib/github-sign-in", async (original) => ({ ...await original<typeof import("@/lib/github-sign-in")>(), goToGitHub: vi.fn() }))

type Setup = { onboarding?: OnboardingDTO; configured?: boolean; accounts?: GitHubInstallationDTO[]; deployment?: DeploymentDTO; owner?: boolean; known?: boolean; name?: string }

function mockServer({ onboarding = fresh, configured = false, accounts = [], deployment, owner = true, known = true, name = "Fury" }: Setup = {}) {
  vi.mocked(goToGitHub).mockReset().mockResolvedValue(true)
  vi.spyOn(api, "onboarding").mockResolvedValue({ onboarding })
  vi.spyOn(api, "access").mockResolvedValue({ name, password_set_at: null, account: owner ? { login: "octo", name: "Octo Cat", linked_at: "" } : null, sessions: [] })
  vi.spyOn(api, "signInMethods").mockResolvedValue({ github: owner, password: false, secret: !owner, github_knows_address: known, setup_finished: false })
  vi.spyOn(api, "createSignInCode").mockResolvedValue({ code: "c0de" })
  vi.spyOn(api, "githubApp").mockResolvedValue({ app: { configured, slug: configured ? "my-forge" : undefined } })
  vi.spyOn(api, "githubInstallations").mockResolvedValue({ installations: accounts })
  vi.spyOn(api, "syncGitHubInstallations").mockResolvedValue({ installations: accounts })
  vi.spyOn(api, "systemStatus").mockResolvedValue({ version: "v1", checks: [{ id: "docker", label: "Docker", status: "READY" }] })
  vi.spyOn(api, "deployments").mockResolvedValue({ deployments: deployment ? [deployment] : [], next_cursor: "" })
  vi.spyOn(api, "deploymentSteps").mockResolvedValue({ deployment_id: "d1", steps: [] })
  vi.spyOn(api, "deploymentLogs").mockResolvedValue({ eof: 1, text: "Building\nError: STRIPE_KEY is missing\n" })
  if (deployment) vi.spyOn(api, "deployment").mockResolvedValue({ deployment })
}

function Address() {
  const { pathname, search } = useLocation()
  return <output data-testid="address">{pathname + search}</output>
}
const address = () => screen.getByTestId("address").textContent

function open(path = "/setup") {
  const page = (
    <StrictMode>
      <MemoryRouter initialEntries={[path]}>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <ThemeProvider><ToastProvider><Routes><Route path="/setup" element={<SetupScreen />} /><Route path="*" element={null} /></Routes><Address /></ToastProvider></ThemeProvider>
        </QueryClientProvider>
      </MemoryRouter>
    </StrictMode>
  )
  return { user: userEvent.setup(), ...render(page) }
}
const title = (name: string) => screen.findByRole("heading", { level: 1, name })
const stepNames = () => within(screen.getByRole("navigation", { name: "Setup steps" })).getAllByRole("listitem").map((item) => item.textContent)

beforeEach(() => {
  vi.stubGlobal("WebSocket", class { close() {} })
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("no answer"))))
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe("the address", () => {
  it("comes first, and the free one needs one click", async () => {
    mockServer()
    const use = vi.spyOn(api, "useFreeAddress").mockResolvedValue({ status: "ok", address: free })
    const { user } = open()
    await title("Where should HostForge live?")
    expect(stepNames()).toEqual(["Address, running", "GitHub, waiting", "First app, waiting"])
    expect(screen.getByText(free)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Use this address" }))
    expect(use).toHaveBeenCalledOnce()
    // The tests run on localhost, which never moves to the public name.
    await title("Connect GitHub")
  })

  it("says why the free address did not work", async () => {
    mockServer()
    vi.spyOn(api, "useFreeAddress").mockRejectedValue(new APIError(409, "free_address_in_use"))
    const { user } = open()
    await user.click(await screen.findByRole("button", { name: "Use this address" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("One of your apps already has this address.")
  })

  it("takes your own domain when both records are right, without a second question", async () => {
    mockServer()
    const record = { hostname: "", resolved_ipv4: [] }
    vi.spyOn(api, "platformDNS").mockResolvedValue({ domain: "forge.example.com", ipv4: "203.0.113.9", dashboard: { ...record, status: "ok" }, apps: { ...record, status: "ok" } })
    const update = vi.spyOn(api, "updatePlatformDomain").mockImplementation(async (platform_domain) => {
      vi.mocked(api.onboarding).mockResolvedValue({ onboarding: { ...fresh, platform_domain, address: platform_domain, address_set: true } })
      return { status: "ok", platform_domain }
    })
    const { user } = open()
    await user.click(await screen.findByRole("radio", { name: /My own domain/ }))
    await user.type(screen.getByLabelText("Domain"), "forge.example.com")
    await user.click(screen.getByRole("button", { name: "Check DNS" }))
    await user.click(await screen.findByRole("button", { name: "Use this domain" }))
    expect(update.mock.calls[0][0]).toBe("forge.example.com")
    await title("Connect GitHub")
  })

  it("can wait when the server cannot have a free one", async () => {
    mockServer({ onboarding: { ...fresh, free_address: "" } })
    const { user } = open()
    await user.click(await screen.findByRole("link", { name: "Do this step later" }))
    await title("Connect GitHub")
  })

  it("is not asked on your own computer", async () => {
    mockServer({ onboarding: local })
    open()
    await title("Connect GitHub")
    expect(stepNames()).toEqual(["GitHub, running", "First app, waiting"])
    expect(screen.getByText(/a push does not deploy/)).toBeInTheDocument()
  })
})

// GitHub gives a code that works for one exchange. Waiting for a click lost it
// when someone left the page, and then GitHub had an app without keys here.
describe("the code from GitHub", () => {
  const exchanged = { app: { configured: true, app_id: 1, slug: "my-forge" }, install_url: "" }

  it("is used at once, and only once", async () => {
    mockServer()
    const exchange = vi.spyOn(api, "githubManifestExchange").mockResolvedValue(exchanged)
    open("/setup?code=abc")
    await waitFor(() => expect(address()).toBe("/setup"))
    expect(exchange).toHaveBeenCalledTimes(1)
    expect(exchange.mock.calls[0][0]).toBe("abc")
  })

  it("is not used again when GitHub is already connected", async () => {
    mockServer({ onboarding: local, configured: true })
    const exchange = vi.spyOn(api, "githubManifestExchange")
    open("/setup?code=abc")
    await screen.findByRole("link", { name: "Choose repositories" })
    expect(exchange).not.toHaveBeenCalled()
  })

  it("can be tried again, or left, after an error", async () => {
    mockServer()
    const exchange = vi.spyOn(api, "githubManifestExchange").mockRejectedValue(new Error("exchange failed"))
    const { user } = open("/setup?code=abc")
    expect(await screen.findByText("GitHub did not connect")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(exchange).toHaveBeenCalledTimes(2))
    await user.click(await screen.findByRole("link", { name: "Start over" }))
    expect(await screen.findByRole("button", { name: "Continue to GitHub" })).toBeInTheDocument()
  })
})

describe("GitHub", () => {
  it("asks GitHub for the repositories when you come back from there", async () => {
    mockServer({ onboarding: local, configured: true })
    vi.mocked(api.syncGitHubInstallations).mockImplementation(async () => {
      vi.mocked(api.githubInstallations).mockResolvedValue({ installations: [acme] })
      return { installations: [acme] }
    })
    vi.spyOn(api, "githubRepositories").mockResolvedValue({ repositories: [] })
    open("/setup?installation_id=7&setup_action=install")
    await title("Deploy your first app")
    expect(api.syncGitHubInstallations).toHaveBeenCalledOnce()
  })

  it("goes back to Settings when the setup was over long ago", async () => {
    mockServer({ onboarding: { ...local, finished: true }, configured: true, accounts: [acme] })
    open("/setup?installation_id=7&setup_action=install")
    await waitFor(() => expect(address()).toBe("/settings/git"))
  })
})

describe("your GitHub account", () => {
  it("becomes the sign-in right after the repositories, without another click here", async () => {
    mockServer({ onboarding: local, configured: true, accounts: [acme], owner: false })
    open("/setup?installation_id=7&setup_action=install")
    await waitFor(() => expect(goToGitHub).toHaveBeenCalledExactlyOnceWith({ link: true, returnTo: "/setup" }))
  })

  it("can wait", async () => {
    mockServer({ onboarding: local, configured: true, accounts: [acme], owner: false })
    vi.spyOn(api, "githubRepositories").mockResolvedValue({ repositories: [] })
    const { user } = open()
    await title("Sign in with GitHub")
    expect(stepNames()).toEqual(["GitHub, running", "First app, waiting"])
    expect(goToGitHub).not.toHaveBeenCalled()
    await user.click(screen.getByRole("link", { name: "Not now" }))
    await title("Deploy your first app")
  })

  it("does not leave for GitHub from an address that GitHub refuses", async () => {
    mockServer({ onboarding: local, configured: true, accounts: [acme], owner: false, known: false })
    open("/setup?installation_id=7&setup_action=install")
    expect(await screen.findByText(`${window.location.origin}/login`)).toBeInTheDocument()
    expect(goToGitHub).not.toHaveBeenCalled()
  })
})

describe("your name", () => {
  it("comes from GitHub, and you can change it", async () => {
    mockServer({ onboarding: local, configured: true, accounts: [acme], name: "" })
    vi.spyOn(api, "githubRepositories").mockResolvedValue({ repositories: [] })
    const save = vi.spyOn(api, "setOwnerName").mockImplementation(async (name) => {
      vi.mocked(api.access).mockResolvedValue({ name, password_set_at: null, account: { login: "octo", name: "", linked_at: "" }, sessions: [] })
      return { status: "ok" }
    })
    const { user } = open()
    await title("What should HostForge call you?")
    const field = screen.getByLabelText("Name")
    expect(field).toHaveValue("Octo Cat")
    await user.clear(field)
    await user.type(field, "Fury{Enter}")
    await title("Deploy your first app")
    expect(save.mock.calls[0][0]).toBe("Fury")
  })

  it("can wait", async () => {
    mockServer({ onboarding: local, configured: true, accounts: [acme], name: "" })
    vi.spyOn(api, "githubRepositories").mockResolvedValue({ repositories: [] })
    const { user } = open()
    await user.click(await screen.findByRole("button", { name: "Not now" }))
    await title("Deploy your first app")
  })
})

describe("the first app", () => {
  const environments = [{ id: "prod", application_id: "p1", name: "Production", slug: "production", kind: "production" as const, ...times }]
  const project = { id: "p1", name: "Shop", description: "", archived: false, ...times }

  it("makes the project and the app, and shows the deploy in the setup", async () => {
    mockServer({ onboarding: local, configured: true, accounts: [acme] })
    vi.spyOn(api, "githubRepositories").mockResolvedValue({ repositories: [{ id: 1, full_name: "acme/shop", private: true, default_branch: "main", clone_url: "https://github.com/acme/shop.git" }] })
    vi.spyOn(api, "compose").mockResolvedValue({ compose: { file: "", parts: [], public_part: "", needs: [], problems: [] } })
  vi.spyOn(api, "repositoryBranches").mockResolvedValue({ branches: ["main"], default_branch: "main" })
    vi.spyOn(api, "applications").mockResolvedValue({ applications: [] })
    vi.spyOn(api, "application").mockResolvedValue({ application: project, environments, services: [], service_bindings: {}, database_instances: {} })
    const createProject = vi.spyOn(api, "createApplication").mockResolvedValue({ application: project })
    const createApp = vi.spyOn(api, "createService").mockRejectedValueOnce(new APIError(502, "repository_not_accessible")).mockResolvedValue({ service: { id: "s1", name: "shop" } as ServiceDTO })
    vi.spyOn(api, "deploy").mockResolvedValue({ deployment: deploy({ status: "QUEUED" }) })
    vi.spyOn(api, "deployment").mockResolvedValue({ deployment: deploy({ status: "QUEUED" }) })

    const { user } = open()
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Repository" })).toBeEnabled())
    await user.click(screen.getByRole("combobox", { name: "Repository" }))
    await user.click(await screen.findByRole("option", { name: "acme/shop" }))
    const name = screen.getByRole("textbox", { name: "Project name" })
    expect(name).toHaveValue("shop")
    await user.clear(name)
    await user.type(name, "Shop")
    await waitFor(() => expect(screen.getByRole("button", { name: "Deploy" })).toBeEnabled())
    await user.click(screen.getByRole("button", { name: "Deploy" }))

    // The project exists now, so the next try uses it.
    expect(await screen.findByText("The app was not added")).toBeInTheDocument()
    vi.mocked(api.applications).mockResolvedValue({ applications: [project] })
    await user.click(screen.getByRole("button", { name: "Deploy" }))
    await waitFor(() => expect(address()).toBe("/setup?deployment=d1"))
    expect(createProject).toHaveBeenCalledExactlyOnceWith({ name: "Shop", description: "" })
    expect(createApp).toHaveBeenLastCalledWith("p1", expect.objectContaining({ name: "shop", environment_id: "prod", branch: "main", auto_deploy: true }))
    await title("Deploying Shop")
    expect(screen.getByText("You can leave this page. The deploy goes on.")).toBeInTheDocument()
  })

  it("opens at the deploy when you come back, and helps after a failure", async () => {
    mockServer({ onboarding: local, configured: true, accounts: [acme], deployment: deploy({ status: "FAILED", error_message: "run_container_failed" }) })
    const variable = vi.spyOn(api, "upsertEnvironmentVariable").mockResolvedValue({} as Awaited<ReturnType<typeof api.upsertEnvironmentVariable>>)
    const redeploy = vi.spyOn(api, "redeploy").mockResolvedValue({ deployment: deploy({ id: "d2" }) })
    const { user } = open()
    await waitFor(() => expect(address()).toBe("/setup?deployment=d1"))
    expect(await screen.findByText("The app did not start.")).toBeInTheDocument()
    expect(await screen.findByText("Error: STRIPE_KEY is missing")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Add variables and try again" }))
    await user.type(screen.getByRole("textbox", { name: "Lines" }), "STRIPE_KEY=x")
    await user.click(screen.getByRole("button", { name: "Save and try again" }))
    await waitFor(() => expect(address()).toBe("/setup?deployment=d2"))
    expect(variable).toHaveBeenCalledWith("p1", "prod", { key: "STRIPE_KEY", value: "x", service_id: "s1" })
    expect(variable.mock.invocationCallOrder[0]).toBeLessThan(redeploy.mock.invocationCallOrder[0])
  })

  it.each([
    ["reached", /Every push to main now goes live by itself/],
    ["failed", /A push does not deploy yet/],
    ["local", /A push does not deploy, so use the Deploy button/],
    ["unknown", null],
  ] as const)("promises a deploy on push only when GitHub reaches the server: %s", async (state, words) => {
    mockServer({ onboarding: { ...local, finished: true }, configured: true, accounts: [acme], deployment: deploy({ status: "SUCCESS", is_active: true, public_url: "https://shop.example.com" }) })
    const webhook = vi.spyOn(api, "githubWebhook").mockResolvedValue({ state, reason: "", received_at: "" })
    open("/setup?deployment=d1")
    await title("Shop is live")
    expect(screen.getByRole("link", { name: /Open the app/ })).toHaveAttribute("href", "https://shop.example.com")
    await waitFor(() => expect(webhook).toHaveResolved())
    const text = () => document.body.textContent ?? ""
    if (words) await waitFor(() => expect(text()).toMatch(words))
    else expect(text()).not.toMatch(/push/i)
  })
})

it("shows a server check only when it fails, with the command", async () => {
  mockServer({ onboarding: local })
  vi.mocked(api.systemStatus).mockResolvedValue({ version: "v1", checks: [{ id: "docker", label: "Docker", status: "ERROR" }, { id: "caddy", label: "Caddy", status: "READY" }] })
  open()
  expect(await screen.findByText("sudo systemctl start docker")).toBeInTheDocument()
  expect(screen.queryByText(/Caddy/)).not.toBeInTheDocument()
})
