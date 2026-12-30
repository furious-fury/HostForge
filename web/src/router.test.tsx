import { render, screen } from "@testing-library/react"
import { MemoryRouter, useLocation } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"

import AppRouter from "@/router"

vi.mock("@/protected-route", () => ({ ProtectedRoute: () => null }))

function Address() {
  const { pathname, search, hash } = useLocation()
  return <output>{pathname + search + hash}</output>
}

describe("old page addresses", () => {
  it.each([
    ["/applications", "/projects"],
    ["/applications/a1/services/s1?environment=staging#backups", "/projects/a1/services/s1?environment=staging#backups"],
    ["/projects/a1", "/projects/a1"],
    ["/status", "/health"],
    ["/docs", "/settings"],
    ["/onboarding?code=abc", "/setup?code=abc"],
  ])("%s opens %s", (from, to) => {
    render(<MemoryRouter initialEntries={[from]}><AppRouter /><Address /></MemoryRouter>)
    expect(screen.getByRole("status")).toHaveTextContent(to)
  })
})
