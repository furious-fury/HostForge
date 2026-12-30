import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { StrictMode } from "react"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, APIError, type SignInMethodsDTO } from "@/api"
import { goToGitHub } from "@/lib/github-sign-in"
import { SignInScreen } from "@/sign-in-screen"
import { ThemeProvider } from "@/theme-provider"

// A test cannot leave the page.
vi.mock("@/lib/github-sign-in", async (original) => ({ ...await original<typeof import("@/lib/github-sign-in")>(), goToGitHub: vi.fn() }))

const secret: SignInMethodsDTO = { password: false, github: false, secret: true, github_knows_address: false, setup_finished: true }
const github: SignInMethodsDTO = { password: false, github: true, secret: false, github_knows_address: true, setup_finished: true }

function Address() {
  const { pathname, search, hash } = useLocation()
  return <output data-testid="address">{pathname + search + hash}</output>
}
const address = () => screen.getByTestId("address").textContent

function open(path = "/login", methods = secret) {
  vi.spyOn(api, "signInMethods").mockResolvedValue(methods)
  render(
    <StrictMode>
      <MemoryRouter initialEntries={[path]}><QueryClientProvider client={new QueryClient()}><ThemeProvider><Routes><Route path="/login" element={<SignInScreen />} /><Route path="*" element={null} /></Routes><Address /></ThemeProvider></QueryClientProvider></MemoryRouter>
    </StrictMode>,
  )
  return userEvent.setup()
}

beforeEach(() => vi.mocked(goToGitHub).mockReset().mockResolvedValue(true))
afterEach(() => { vi.restoreAllMocks(); window.sessionStorage.clear(); window.localStorage.clear() })

describe("the admin secret", () => {
  it.each([
    [new APIError(401, "invalid_api_token"), "This is not the admin secret of this server."],
    [new APIError(429, "rate_limited"), "Too many tries. Wait a minute, then try again."],
    [new TypeError("Failed to fetch"), "HostForge does not answer."],
  ])("says what went wrong: %s", async (error, words) => {
    vi.spyOn(api, "login").mockRejectedValue(error)
    const user = open()
    const field = await screen.findByLabelText("Admin secret")
    await user.type(field, "wrong{Enter}")
    await waitFor(() => expect(field).toHaveAccessibleDescription(expect.stringContaining(words)))
  })

  it("shows only when you ask", async () => {
    const user = open()
    const field = await screen.findByLabelText("Admin secret")
    expect(field).toHaveAttribute("type", "password")
    // Browsers ignore "off" on a password. This value stops the autofill.
    expect(field).toHaveAttribute("autocomplete", "new-password")
    await user.click(screen.getByRole("button", { name: "Show the admin secret" }))
    expect(field).toHaveAttribute("type", "text")
  })

  it.each([
    ["/deployments/d1", "/deployments/d1"],
    // A link must not send people to another site after they sign in.
    ["//example.com", "/"],
    ["/\\example.com", "/"],
    ["https://example.com", "/"],
  ])("with the way back %s, opens %s", async (returnTo, page) => {
    vi.spyOn(api, "login").mockResolvedValue({ authenticated: true })
    const user = open(`/login?returnTo=${encodeURIComponent(returnTo)}`)
    await user.type(await screen.findByLabelText("Admin secret"), "right{Enter}")
    await waitFor(() => expect(address()).toBe(page))
  })
})

describe("the password", () => {
  it("works beside GitHub, and greets you in a browser that knows you", async () => {
    window.localStorage.setItem("hostforge-name", "Fury")
    const signIn = vi.spyOn(api, "signInWithPassword").mockRejectedValueOnce(new APIError(401, "wrong_password")).mockResolvedValue({ authenticated: true })
    const user = open("/login?returnTo=%2Fbackups", { ...github, password: true })
    const field = await screen.findByLabelText("Password")
    expect(screen.getByRole("heading", { name: "Welcome back, Fury" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Sign in with GitHub" })).toBeInTheDocument()
    expect(screen.queryByLabelText("Admin secret")).not.toBeInTheDocument()
    await user.type(field, "wrong{Enter}")
    await waitFor(() => expect(field).toHaveAccessibleDescription(expect.stringContaining("This password is not right.")))
    await user.clear(field)
    await user.type(field, "right{Enter}")
    await waitFor(() => expect(address()).toBe("/backups"))
    expect(signIn).toHaveBeenLastCalledWith("right", expect.anything())
  })

  it("names nobody to a stranger, and opens the setup of a new server", async () => {
    vi.spyOn(api, "signInWithPassword").mockResolvedValue({ authenticated: true })
    const user = open("/login", { ...secret, secret: false, password: true, setup_finished: false })
    await user.type(await screen.findByLabelText("Password"), "right{Enter}")
    await waitFor(() => expect(address()).toBe("/setup"))
  })
})

describe("GitHub", () => {
  it("is the only way in after the account is linked", async () => {
    const user = open("/login?returnTo=%2Fbackups", github)
    await user.click(await screen.findByRole("button", { name: "Sign in with GitHub" }))
    expect(goToGitHub).toHaveBeenCalledWith({ returnTo: "/backups" })
    expect(screen.queryByLabelText("Admin secret")).not.toBeInTheDocument()
    expect(screen.queryByText(/sudo hostforge login/)).not.toBeInTheDocument()
    expect(screen.queryByText(/new address for GitHub/)).not.toBeInTheDocument()
  })

  it("warns when GitHub does not know the address", async () => {
    open("/login", { ...github, github_knows_address: false })
    expect(await screen.findByText(/new address for GitHub/)).toBeInTheDocument()
  })

  it("uses the code once and opens the page from before", async () => {
    window.sessionStorage.setItem("hostforge-after-github", "/backups")
    const finish = vi.spyOn(api, "finishGitHubSignIn").mockResolvedValue({ status: "ok" })
    open("/login?code=abc&state=xyz", github)
    await waitFor(() => expect(address()).toBe("/backups"))
    expect(finish).toHaveBeenCalledExactlyOnceWith("abc", "xyz")
  })

  it("names the account that has no access", async () => {
    vi.spyOn(api, "finishGitHubSignIn").mockRejectedValue(new APIError(403, "github_account_refused", "mallory"))
    const user = open("/login?code=abc&state=xyz", github)
    expect(await screen.findByRole("heading", { name: "No access" })).toBeInTheDocument()
    expect(screen.getByText("mallory")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Use another account" }))
    expect(goToGitHub).toHaveBeenCalledWith({ choose: true, returnTo: "/" })
  })

  it("changes nothing when you say no on GitHub", async () => {
    const finish = vi.spyOn(api, "finishGitHubSignIn")
    open("/login?error=access_denied&state=xyz", github)
    expect(await screen.findByText("You stopped on GitHub.")).toBeInTheDocument()
    expect(finish).not.toHaveBeenCalled()
  })
})

describe("the link from the server", () => {
  it("waits for a click, then opens the setup of a new server", async () => {
    const use = vi.spyOn(api, "useSignInLink").mockResolvedValue({ authenticated: true })
    const user = open("/login#c0de", { ...secret, setup_finished: false })
    expect(await screen.findByText(/Next, the setup opens/)).toBeInTheDocument()
    // A preview of the link in a chat must not use it up.
    expect(use).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Sign in" }))
    await waitFor(() => expect(address()).toBe("/setup"))
    expect(use).toHaveBeenCalledExactlyOnceWith("c0de")
  })

  it("says how to get a new one when it is used up", async () => {
    vi.spyOn(api, "useSignInLink").mockRejectedValue(new APIError(401, "login_code_invalid"))
    const user = open("/login#c0de")
    await screen.findByText(/Every other browser is signed out/)
    await user.click(screen.getByRole("button", { name: "Sign in" }))
    expect(await screen.findByText(/works once, for 15 minutes/)).toBeInTheDocument()
    expect(screen.getByText("sudo hostforge login")).toBeInTheDocument()
    await user.click(screen.getByRole("link", { name: "Go to the sign-in" }))
    expect(await screen.findByLabelText("Admin secret")).toBeInTheDocument()
  })

  it("goes on by itself after a move to another address", async () => {
    const use = vi.spyOn(api, "useSignInLink").mockResolvedValue({ authenticated: true })
    open("/login?returnTo=%2Fsetup&moved=1#c0de")
    await waitFor(() => expect(address()).toBe("/setup"))
    expect(use).toHaveBeenCalledOnce()
  })
})
