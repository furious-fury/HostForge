import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"

import { Access } from "@/access-settings"
import { api, type AccessDTO, type SessionDTO } from "@/api"
import { goToGitHub } from "@/lib/github-sign-in"
import { ToastProvider } from "@/toast-provider"

vi.mock("@/lib/github-sign-in", async (original) => ({ ...await original<typeof import("@/lib/github-sign-in")>(), goToGitHub: vi.fn().mockResolvedValue(true) }))

const session = (id: string, overrides: Partial<SessionDTO> = {}): SessionDTO => ({ id, method: "github", ip: "203.0.113.9", user_agent: "Windows Chrome/140", created_at: "2026-12-30T10:00:00Z", last_seen_at: "2026-12-30T10:00:00Z", current: false, ...overrides })
const here = session("here", { current: true })
const phone = session("phone", { user_agent: "iPhone Safari/604", method: "link" })
const owner = { login: "octo", name: "Octo Cat", linked_at: "2026-12-30T10:00:00Z" }

function show({ account = owner, sessions = [here], name = "Fury", password_set_at = null }: Partial<AccessDTO> = {}, { known = true, configured = true } = {}) {
  vi.spyOn(api, "access").mockResolvedValue({ name, password_set_at, account, sessions })
  vi.spyOn(api, "signInMethods").mockResolvedValue({ github: true, password: false, secret: false, github_knows_address: known, setup_finished: true })
  render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><Access app={{ configured, slug: "my-forge" }} /></ToastProvider></QueryClientProvider></MemoryRouter>)
  return userEvent.setup()
}

afterEach(() => { vi.restoreAllMocks(); window.localStorage.clear() })

it("links your GitHub account to a server that still uses the secret", async () => {
  const user = show({ account: null })
  await user.click(await screen.findByRole("button", { name: "Use my GitHub account" }))
  expect(goToGitHub).toHaveBeenCalledWith({ link: true, choose: false, returnTo: "/settings/access" })
})

it("lets GitHub ask for the account when you change it", async () => {
  const user = show()
  expect(await screen.findByText("octo")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Change" }))
  expect(goToGitHub).toHaveBeenCalledWith({ link: true, choose: true, returnTo: "/settings/access" })
})

it("gives the address to add when GitHub does not know it", async () => {
  show({}, { known: false })
  expect(await screen.findByText(`${window.location.origin}/login`)).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "Open the app on GitHub" })).toHaveAttribute("href", "https://github.com/settings/apps/my-forge")
  expect(screen.getByRole("button", { name: "Try it" })).toBeInTheDocument()
})

it("saves a new password only when it is long enough", async () => {
  const user = show()
  const save = vi.spyOn(api, "setOwnerPassword").mockResolvedValue({ status: "ok" })
  const field = await screen.findByLabelText("New password")
  const button = within(field.closest("form")!).getByRole("button", { name: "Save" })
  expect(screen.getByText("Not set")).toBeInTheDocument()
  await user.type(field, "eleven char")
  expect(button).toBeDisabled()
  await user.type(field, "s")
  await user.click(button)
  expect(save.mock.calls[0][0]).toBe("eleven chars")
  await waitFor(() => expect(field).toHaveValue(""))
})

it("changes your name and remembers it for the sign-in page", async () => {
  const user = show()
  const save = vi.spyOn(api, "setOwnerName").mockResolvedValue({ status: "ok" })
  const field = await screen.findByLabelText("Name")
  expect(window.localStorage.getItem("hostforge-name")).toBe("Fury")
  await user.clear(field)
  await user.type(field, "Zoë")
  vi.mocked(api.access).mockResolvedValue({ name: "Zoë", password_set_at: null, account: owner, sessions: [here] })
  await user.click(within(field.closest("form")!).getByRole("button", { name: "Save" }))
  expect(save.mock.calls[0][0]).toBe("Zoë")
  await waitFor(() => expect(window.localStorage.getItem("hostforge-name")).toBe("Zoë"))
})

it("needs the GitHub connection first", async () => {
  show({ account: null }, { configured: false })
  expect(await screen.findByRole("link", { name: "Connect GitHub" })).toHaveAttribute("href", "/setup")
})

it("lists the devices and signs out one or all others", async () => {
  const user = show({ sessions: [here, phone] })
  const end = vi.spyOn(api, "endSession").mockResolvedValue({ status: "ok" })
  const endOthers = vi.spyOn(api, "endOtherSessions").mockResolvedValue({ status: "ok" })
  const row = within((await screen.findByText("Safari on iPhone")).closest("tr")!)
  expect(row.getByText("Link from the server")).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Sign out Chrome on Windows" })).not.toBeInTheDocument()
  await user.click(row.getByRole("button", { name: "Sign out Safari on iPhone" }))
  expect(end.mock.calls[0][0]).toBe("phone")

  vi.mocked(api.access).mockResolvedValue({ name: "Fury", password_set_at: null, account: owner, sessions: [here] })
  await user.click(screen.getByRole("button", { name: "Sign out all other devices" }))
  expect(endOthers).toHaveBeenCalledOnce()
  await waitFor(() => expect(screen.queryByText("Safari on iPhone")).not.toBeInTheDocument())
  expect(screen.queryByRole("button", { name: "Sign out all other devices" })).not.toBeInTheDocument()
})
