import { act, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

import { apiRequest } from "@/api"
import { useServerTime } from "@/server-clock"

function Clock() {
  return <output>{useServerTime()?.toISOString().slice(11, 19) ?? "unknown"}</output>
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it("shows the server's time, not the time of this computer, and keeps it running", async () => {
  vi.useFakeTimers({ now: Date.parse("2026-12-30T09:00:00Z") })
  vi.stubGlobal("fetch", async () => new Response("{}", { headers: { Date: "Wed, 30 Dec 2026 14:02:30 GMT" } }))
  render(<Clock />)
  expect(screen.getByRole("status")).toHaveTextContent("unknown")

  await act(() => apiRequest("/api/system/status"))
  expect(screen.getByRole("status")).toHaveTextContent("14:02:30")
  act(() => vi.advanceTimersByTime(5000))
  expect(screen.getByRole("status")).toHaveTextContent("14:02:35")
})
