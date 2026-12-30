import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { api, APIError, type DNSCheckDTO, type GitHubInstallationDTO, type HostSampleDTO, type OnboardingDTO, type SettingsDTO } from "@/api"
import { gibibyte } from "@/lib/format"
import { SettingsScreen } from "@/settings-screens"
import { ThemeProvider } from "@/theme-provider"
import { ToastProvider } from "@/toast-provider"

const settings = {
  build: { version_display: "v1.2.3", commit: "abcdef1234567890", go_version: "go1.25", os: "linux", arch: "amd64", started_at: "2026-12-01T10:00:00Z", uptime_seconds: 273_600 },
  server: { app_memory_bytes: gibibyte / 2, app_cpu_millis: 1000, deploy_concurrency: 2, session_ttl_minutes: 720 },
  webhooks: { base_path: "/hooks/github" },
  dns: { server_ipv4: "203.0.113.9", server_ipv4_env: "HOSTFORGE_DNS_SERVER_IPV4" },
  platform: { configured: true, domain: "forge.example.com", managed_domain_count: 4 },
} as SettingsDTO

const acme: GitHubInstallationDTO = { installation_id: 7, account_login: "acme", account_type: "Organization", repo_selection: "selected", suspended: false }
const check = (hostname: string, status: DNSCheckDTO["status"], resolved_ipv4: string[] = []): DNSCheckDTO => ({ hostname, status, resolved_ipv4 })

function show(page: ReactNode) {
  render(<MemoryRouter><ThemeProvider><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>{page}</ToastProvider></QueryClientProvider></ThemeProvider></MemoryRouter>)
  return userEvent.setup()
}

const row = async (name: string) => within((await screen.findByText(name)).closest("tr")!)

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.spyOn(api, "hostSnapshot").mockResolvedValue({ supported: true, sample: { per_core_pct: [1, 2], mem: { total_bytes: 4 * gibibyte } } as HostSampleDTO })
  vi.spyOn(api, "settings").mockResolvedValue(settings)
  vi.spyOn(api, "platformDNS").mockImplementation(async (domain) => ({ domain, ipv4: "203.0.113.9", dashboard: check(domain, "ok"), apps: check(`x.${domain}`, "ok") }))
  vi.spyOn(api, "onboarding").mockResolvedValue({ onboarding: { address: "", address_set: false, free_address: "hostforge.203-0-113-9.sslip.io" } as OnboardingDTO })
  vi.spyOn(api, "githubApp").mockResolvedValue({ app: { configured: true, slug: "my-forge", app_id: 1 } })
  vi.spyOn(api, "access").mockResolvedValue({ name: "Fury", password_set_at: null, account: { login: "octo", name: "", linked_at: "" }, sessions: [] })
  vi.spyOn(api, "createSignInCode").mockResolvedValue({ code: "c0de" })
  vi.spyOn(api, "githubInstallations").mockResolvedValue({ installations: [acme] })
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it("shows the address and what DNS answers for it", async () => {
  vi.mocked(api.platformDNS).mockResolvedValue({ domain: "forge.example.com", ipv4: "203.0.113.9", dashboard: check("forge.example.com", "ok"), apps: check("x.forge.example.com", "pending", ["198.51.100.1"]) })
  show(<SettingsScreen tab="Address" />)
  expect(await screen.findByRole("link", { name: /forge\.example\.com/ })).toHaveAttribute("href", "https://forge.example.com")
  const records = within(await screen.findByRole("table", { name: "DNS records" }))
  expect(records.getByText("Points here")).toBeInTheDocument()
  expect(records.getByText("Points elsewhere")).toBeInTheDocument()
  expect(records.getByText("198.51.100.1")).toBeInTheDocument()
})

it("offers the free address and your own domain when there is none", async () => {
  vi.mocked(api.settings).mockResolvedValue({ ...settings, platform: { configured: false, domain: "", managed_domain_count: 0 } })
  vi.spyOn(api, "useFreeAddress").mockResolvedValue({ status: "ok", address: "hostforge.203-0-113-9.sslip.io" })
  const user = show(<SettingsScreen tab="Address" />)
  expect(await screen.findByText("name.203-0-113-9.sslip.io")).toBeInTheDocument()
  expect(within(screen.getByRole("region", { name: "Use your own domain" })).getByLabelText("New domain")).toBeInTheDocument()
  expect(api.platformDNS).not.toHaveBeenCalled()
  await user.click(await screen.findByRole("button", { name: "Use this address" }))
  expect(await screen.findByRole("link", { name: "Open the new address" })).toHaveAttribute("href", "https://hostforge.203-0-113-9.sslip.io/login?returnTo=%2Fsettings%2Faddress&moved=1#c0de")
})

it("changes the domain only after its DNS is right and you confirm", async () => {
  const update = vi.spyOn(api, "updatePlatformDomain").mockResolvedValue({ platform_domain: "new.example.com" } as Awaited<ReturnType<typeof api.updatePlatformDomain>>)
  const user = show(<SettingsScreen tab="Address" />)
  const field = await screen.findByLabelText("New domain")
  expect(screen.getByRole("button", { name: "Check DNS" })).toBeDisabled()

  vi.mocked(api.platformDNS).mockResolvedValueOnce({ domain: "new.example.com", ipv4: "203.0.113.9", dashboard: check("new.example.com", "lookup_error"), apps: check("x.new.example.com", "ok") })
  await user.type(field, "https://New.example.com/")
  await user.click(screen.getByRole("button", { name: "Check DNS" }))
  expect(await screen.findByText("No record found")).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Change domain" })).not.toBeInTheDocument()

  await user.click(within(field.closest("form")!).getByRole("button", { name: "Check again" }))
  await user.click(await screen.findByRole("button", { name: "Change domain" }))
  const dialog = within(await screen.findByRole("alertdialog"))
  expect(dialog.getByText(/Links to your apps under forge\.example\.com stop working/)).toBeInTheDocument()
  expect(update).not.toHaveBeenCalled()
  await user.click(dialog.getByRole("button", { name: "Change domain" }))

  expect(await screen.findByRole("link", { name: "Open the new address" })).toHaveAttribute("href", "https://new.example.com/login?returnTo=%2Fsettings%2Faddress&moved=1#c0de")
  expect(update.mock.calls[0][0]).toBe("new.example.com")
  // GitHub keeps the old addresses, so the page must say them.
  expect(await screen.findByText("https://new.example.com/login")).toBeInTheDocument()
  expect(await screen.findByText("https://new.example.com/hooks/github")).toBeInTheDocument()
})

it("says why a domain change did not happen", async () => {
  vi.spyOn(api, "updatePlatformDomain").mockRejectedValue(new APIError(409, "database_gateway_has_active_connections"))
  const user = show(<SettingsScreen tab="Address" />)
  await user.type(await screen.findByLabelText("New domain"), "new.example.com")
  await user.click(screen.getByRole("button", { name: "Check DNS" }))
  await user.click(await screen.findByRole("button", { name: "Change domain" }))
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Change domain" }))
  expect(await screen.findByText(/Turn outside access off on every database first/)).toBeInTheDocument()
})

it("lists the GitHub accounts and warns about a paused one", async () => {
  vi.mocked(api.githubInstallations).mockResolvedValue({ installations: [acme, { ...acme, installation_id: 8, account_login: "ada", account_type: "User", repo_selection: "all", suspended: true }] })
  const sync = vi.spyOn(api, "syncGitHubInstallations").mockResolvedValue({ installations: [acme] } as Awaited<ReturnType<typeof api.syncGitHubInstallations>>)
  const user = show(<SettingsScreen tab="Git providers" />)
  expect((await row("acme")).getByText("Only the ones you chose")).toBeInTheDocument()
  expect((await row("acme")).getByRole("link", { name: "Change on GitHub" })).toHaveAttribute("href", "https://github.com/organizations/acme/settings/installations/7")
  expect((await row("ada")).getByRole("link", { name: "Change on GitHub" })).toHaveAttribute("href", "https://github.com/settings/installations/8")
  expect(screen.getByText("GitHub paused the access to ada")).toBeInTheDocument()
  expect(await screen.findByText("https://forge.example.com/hooks/github")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Check again" }))
  expect(sync).toHaveBeenCalled()
})

it("disconnects GitHub only after a confirmation", async () => {
  const remove = vi.spyOn(api, "deleteGitHubApp").mockResolvedValue({ status: "deleted" })
  const user = show(<SettingsScreen tab="Git providers" />)
  await user.click(await screen.findByRole("button", { name: "Disconnect" }))
  expect(remove).not.toHaveBeenCalled()
  expect(screen.getByRole("alertdialog")).toHaveTextContent("Signing in with GitHub stops too.")
  vi.mocked(api.githubApp).mockResolvedValue({ app: { configured: false } })
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Disconnect" }))
  expect(await screen.findByRole("link", { name: "Connect GitHub" })).toHaveAttribute("href", "/setup")
  expect(remove).toHaveBeenCalledOnce()
})

const slider = (name: string) => screen.findByRole("slider", { name })

it("changes only the limit that you moved, and shows the new value", async () => {
  const update = vi.spyOn(api, "updateServerSettings").mockResolvedValue({ ...settings.server, app_memory_bytes: gibibyte })
  const user = show(<SettingsScreen tab="General" />)
  const memory = await slider("Memory")
  expect(memory).toHaveAttribute("aria-valuetext", "512 MB")
  const form = within(memory.closest("form")!)
  expect(form.getByRole("button", { name: "Save" })).toBeDisabled()
  memory.focus()
  await user.keyboard("{ArrowRight}")
  await user.click(form.getByRole("button", { name: "Save" }))
  expect(update).toHaveBeenCalledWith({ app_memory_bytes: gibibyte })
  await vi.waitFor(() => expect(form.getByRole("button", { name: "Save" })).toBeDisabled())
  expect(memory).toHaveAttribute("aria-valuetext", "1.0 GB")
})

it("ends the sliders at what the server has, then no limit, with a warning", async () => {
  const user = show(<SettingsScreen tab="General" />)
  const [memory, cpu] = [await slider("Memory"), await slider("CPU")]
  cpu.focus()
  await user.keyboard("{End}{ArrowLeft}")
  expect(cpu).toHaveAttribute("aria-valuetext", "2 CPU cores")
  memory.focus()
  await user.keyboard("{End}")
  expect(memory).toHaveAttribute("aria-valuetext", "No limit")
  expect(screen.getByText(/one app can take all the memory/)).toBeInTheDocument()
})

it("keeps odd values from the config file as a choice", async () => {
  vi.mocked(api.settings).mockResolvedValue({ ...settings, server: { ...settings.server, app_memory_bytes: 700 * 1024 ** 2, session_ttl_minutes: 90 } })
  show(<SettingsScreen tab="General" />)
  expect(await slider("Memory")).toHaveAttribute("aria-valuetext", "700 MB")
  cleanup()
  show(<SettingsScreen tab="Access" />)
  expect(await screen.findByRole("combobox", { name: "Stay signed in for" })).toHaveTextContent("90 minutes")
})

it("keeps your change when the server refuses it", async () => {
  vi.spyOn(api, "updateServerSettings").mockRejectedValue(new APIError(422, "invalid_server_settings"))
  const user = show(<SettingsScreen tab="General" />)
  const deploys = await slider("At the same time")
  deploys.focus()
  await user.keyboard("{ArrowRight}")
  await user.click(within(deploys.closest("form")!).getByRole("button", { name: "Save" }))
  expect(await screen.findByText(/This server cannot use that value/)).toBeInTheDocument()
  expect(deploys).toHaveAttribute("aria-valuetext", "3 deploys")
})

it("shows no paths or ports", async () => {
  show(<SettingsScreen tab="General" />)
  expect(await screen.findByText("v1.2.3")).toBeInTheDocument()
  expect(screen.getByText("3 days, 4 hours")).toHaveAttribute("title", expect.stringContaining("Running since"))
  expect(screen.queryByText(/hostforge\.env|HOSTFORGE_|\/var\/lib/)).not.toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Dark" })).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "Documentation" })).toHaveAttribute("href", expect.stringContaining("github.com"))
})

it("has a tab for each part", async () => {
  show(<SettingsScreen tab="Address" />)
  const tabs = within(screen.getByRole("navigation", { name: "Settings navigation" })).getAllByRole("link")
  expect(tabs.map((tab) => [tab.textContent, tab.getAttribute("href")])).toEqual([["General", "/settings"], ["Address", "/settings/address"], ["Git providers", "/settings/git"], ["Notifications", "/settings/notifications"], ["Cleanup", "/settings/cleanup"], ["Access", "/settings/access"]])
  expect(tabs[1]).toHaveAttribute("aria-current", "page")
})
