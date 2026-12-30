import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"

import { api, APIError } from "@/api"
import { SignInScreen } from "@/sign-in-screen"
import { ThemeProvider } from "@/theme-provider"

function Address() {
  const { pathname, search } = useLocation()
  return <output data-testid="address">{pathname + search}</output>
}

function open(path = "/login") {
  render(<MemoryRouter initialEntries={[path]}><QueryClientProvider client={new QueryClient()}><ThemeProvider><SignInScreen /><Address /></ThemeProvider></QueryClientProvider></MemoryRouter>)
  return userEvent.setup()
}

afterEach(() => vi.restoreAllMocks())

it.each([
  [new APIError(401, "invalid_api_token"), "This is not the admin secret of this server."],
  [new APIError(429, "rate_limited"), "Too many tries. Wait a minute, then try again."],
  [new TypeError("Failed to fetch"), "HostForge does not answer."],
])("says what went wrong: %s", async (error, words) => {
  vi.spyOn(api, "login").mockRejectedValue(error)
  const user = open()
  const field = screen.getByLabelText("Admin secret")
  await user.type(field, "wrong{Enter}")
  await waitFor(() => expect(field).toHaveAccessibleDescription(expect.stringContaining(words)))
})

it("shows the secret only when you ask", async () => {
  const user = open()
  const field = screen.getByLabelText("Admin secret")
  expect(field).toHaveAttribute("type", "password")
  await user.click(screen.getByRole("button", { name: "Show the admin secret" }))
  expect(field).toHaveAttribute("type", "text")
})

it.each([
  ["/deployments/d1", "/deployments/d1"],
  // A link must not send people to another site after they sign in.
  ["//example.com", "/"],
  ["/\\example.com", "/"],
  ["https://example.com", "/"],
])("after the sign-in, %s opens %s", async (returnTo, page) => {
  vi.spyOn(api, "login").mockResolvedValue({ authenticated: true })
  const user = open(`/login?returnTo=${encodeURIComponent(returnTo)}`)
  await user.type(screen.getByLabelText("Admin secret"), "right{Enter}")
  await waitFor(() => expect(screen.getByTestId("address")).toHaveTextContent(page))
  expect(screen.getByTestId("address").textContent).toBe(page)
})
