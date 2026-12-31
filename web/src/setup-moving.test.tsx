// @vitest-environment-options {"url":"https://203.0.113.9/setup"}
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { api, type OnboardingDTO } from "@/api"
import { SetupScreen } from "@/setup-screen"
import { SignInScreen } from "@/sign-in-screen"
import { ThemeProvider } from "@/theme-provider"
import { ToastProvider } from "@/toast-provider"

// This page is at the bare IP address of the server. localhost never moves.
const free = "hostforge.203-0-113-9.sslip.io"
const state = { address: free, address_set: true, free_address: free, finished: false } as OnboardingDTO

function open(page = <SetupScreen />, path = "/setup") {
  render(<MemoryRouter initialEntries={[path]}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ThemeProvider><ToastProvider>{page}</ToastProvider></ThemeProvider></QueryClientProvider></MemoryRouter>)
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("no answer"))))
  vi.spyOn(api, "onboarding").mockResolvedValue({ onboarding: state })
  vi.spyOn(api, "access").mockResolvedValue({ name: "", password_set_at: null, account: null, sessions: [] })
  vi.spyOn(api, "signInMethods").mockResolvedValue({ github: false, password: false, secret: true, github_knows_address: false, setup_finished: false })
  vi.spyOn(api, "createSignInCode").mockResolvedValue({ code: "c0de" })
  vi.spyOn(api, "githubApp").mockResolvedValue({ app: { configured: false } })
  vi.spyOn(api, "githubInstallations").mockResolvedValue({ installations: [] })
  vi.spyOn(api, "deployments").mockResolvedValue({ deployments: [], next_cursor: "" })
  vi.spyOn(api, "systemStatus").mockResolvedValue({ version: "v1", checks: [] })
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it("waits for the new address, then says what can stop it, and lets you stay", async () => {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  open()
  expect(await screen.findByRole("heading", { level: 1, name: "Your new address" })).toBeInTheDocument()
  expect(fetch).toHaveBeenCalledWith(`https://${free}/api/version`, expect.objectContaining({ mode: "no-cors" }))
  expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  await act(() => vi.advanceTimersByTimeAsync(61_000))
  expect(screen.getByRole("alert")).toHaveTextContent("Ports 80 and 443 of the server must be open to the internet.")
  expect(screen.getByRole("link", { name: "Open it now" })).toHaveAttribute("href", `https://${free}/login?returnTo=%2Fsetup&moved=1#c0de`)
  await user.click(screen.getByRole("button", { name: "Stay here for now" }))
  expect(screen.getByRole("heading", { level: 1, name: "Connect GitHub" })).toBeInTheDocument()
})

it("does not offer to stay when the old address stops", async () => {
  vi.mocked(api.onboarding).mockResolvedValue({ onboarding: { ...state, address: "forge.example.com" } })
  open()
  await screen.findByRole("heading", { level: 1, name: "Your new address" })
  await act(() => vi.advanceTimersByTimeAsync(61_000))
  expect(screen.getByRole("alert")).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Stay here for now" })).not.toBeInTheDocument()
})

it("spends the code from GitHub before it moves", async () => {
  const exchange = vi.spyOn(api, "githubManifestExchange").mockRejectedValue(new Error("used"))
  open(undefined, "/setup?code=abc&state=xyz")
  expect(await screen.findByText("GitHub did not connect")).toBeInTheDocument()
  expect(exchange).toHaveBeenCalledWith("abc", "xyz")
})

it("explains the browser warning on the sign-in page", () => {
  open(<SignInScreen />, "/login")
  expect(screen.getByText(/Your browser shows a warning here/)).toBeInTheDocument()
})
