import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"

import { api, type CleanupDTO, type ServerSettingsDTO } from "@/api"
import { CleanupNow, KeepForm } from "@/cleanup-settings"
import { ToastProvider } from "@/toast-provider"

afterEach(() => vi.restoreAllMocks())

const show = (screen: ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><ToastProvider>{screen}</ToastProvider></MemoryRouter></QueryClientProvider>,
)

const done: CleanupDTO = { running: false, last: { finished_at: new Date(Date.now() - 600_000).toISOString(), freed_bytes: 3 * 1024 ** 3, images: 2, containers: 0, build_logs: 1, folders: 0, failed: [] } }
const saved: ServerSettingsDTO = { app_memory_bytes: 0, app_cpu_millis: 0, deploy_concurrency: 2, session_ttl_minutes: 720, cleanup_hours: 1, images_kept: 3, build_log_days: 90, build_cache_bytes: 20 * 1024 ** 3, app_log_bytes: 100 * 1024 ** 2 }

it("says what the last cleanup did, and starts one", async () => {
  vi.spyOn(api, "cleanup").mockResolvedValue(done)
  const start = vi.spyOn(api, "startCleanup").mockResolvedValue({ ...done, running: true })
  show(<CleanupNow hours={1} />)
  expect(await screen.findByText("3.0 GB")).toBeInTheDocument()
  expect(screen.getByText("2 app images, 1 build log")).toBeInTheDocument()
  expect(screen.getByText("in 50m")).toBeInTheDocument()

  const button = screen.getByRole("button", { name: "Clean up now" })
  await userEvent.click(button)
  expect(start).toHaveBeenCalledOnce()
  expect(await screen.findByText("Cleaning up")).toBeInTheDocument()
  expect(button).toBeDisabled()
})

it("names the parts that did not work", async () => {
  vi.spyOn(api, "cleanup").mockResolvedValue({ ...done, last: { ...done.last!, freed_bytes: 0, images: 0, build_logs: 0, failed: ["build_cache"] } })
  show(<CleanupNow hours={0} />)
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not clean: build cache.")
  expect(screen.getByText("Nothing")).toBeInTheDocument()
  expect(screen.getByText("Off")).toBeInTheDocument()
})

it("works before the first cleanup", async () => {
  vi.spyOn(api, "cleanup").mockResolvedValue({ running: false, last: null })
  show(<CleanupNow hours={1} />)
  expect(await screen.findByText("Nothing was cleaned yet.")).toBeInTheDocument()
})

it("saves only the values that you changed", async () => {
  const save = vi.spyOn(api, "updateServerSettings").mockResolvedValue({ ...saved, build_log_days: 0 })
  show(<KeepForm saved={{ ...saved, images_kept: 4 }} />)
  expect(screen.getByRole("slider", { name: "App images" })).toHaveAttribute("aria-valuetext", "4 images")
  const logs = screen.getByRole("slider", { name: "Build logs" })
  expect(logs).toHaveAttribute("aria-valuetext", "90 days")
  logs.focus()
  await userEvent.keyboard("{End}")
  expect(logs).toHaveAttribute("aria-valuetext", "Always")
  await userEvent.click(screen.getByRole("button", { name: "Save" }))
  await waitFor(() => expect(save).toHaveBeenCalledWith({ build_log_days: 0 }))
})
