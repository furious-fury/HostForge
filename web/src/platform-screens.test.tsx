import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

import { api, type SettingsDTO } from "@/api"
import { SystemStatusScreen } from "@/platform-screens"

afterEach(() => vi.restoreAllMocks())

it("does not count a check that this server does not use as a problem", async () => {
  vi.spyOn(api, "systemStatus").mockResolvedValue({ version: "v1", checks: [{ id: "docker", label: "Docker daemon", status: "RUNNING" }, { id: "caddy", label: "Caddy (HTTPS)", status: "SKIPPED" }] })
  vi.spyOn(api, "hostSnapshot").mockResolvedValue({ supported: false })
  vi.spyOn(api, "settings").mockResolvedValue({ build: { uptime_seconds: 60, started_at: "2026-07-01T00:00:00Z" }, caddy: {}, paths: {} } as SettingsDTO)
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SystemStatusScreen /></QueryClientProvider>)

  expect(await screen.findByText("All platform checks are healthy")).toBeInTheDocument()
  expect(screen.getByText("Not used")).toBeInTheDocument()
})
