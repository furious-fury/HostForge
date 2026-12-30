import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, type ApplicationDTO, type DeployStatsDTO, type HostMinuteDTO, type HTTPRequestDTO } from "@/api"
import { ObservabilityScreen, type ObservabilityTab } from "@/observability-screen"

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const minuteOf = (minutes: number, cpu: number): HostMinuteDTO => ({ at: ago(minutes), cpu_pct: cpu, memory_pct: 41, disk_pct: 30, rx_bps: 2048, tx_bps: 1024 })
const stats: DeployStatsDTO = {
  ended: 12, failed: 2, typical_ms: 28_000, longest_ms: 79_000,
  steps: [
    { step: "clone", failed: 0, typical_ms: 1_800, longest_ms: 2_000 },
    { step: "disk_check", failed: 1, typical_ms: 0, longest_ms: 0 },
    { step: "railpack_build", failed: 1, typical_ms: 25_000, longest_ms: 76_000 },
    { step: "health_check", failed: 0, typical_ms: 400, longest_ms: 1_000 },
  ],
  times: [{ at: ago(90), duration_ms: 79_000 }, { at: ago(30), duration_ms: 28_000 }],
}
const request = (id: number, method: string, path: string, status: number) => ({ id, request_id: `req-${id}`, method, path, status, duration_ms: 12, started_at: ago(1) }) as HTTPRequestDTO
const summary = { window_hours: 24, http_request_count: 3117, http_error_count: 14, http_server_error_count: 3, http_duration_p50_ms: 1, http_duration_p95_ms: 80, http_oldest_at: ago(180) }

function Address() {
  const { pathname, search } = useLocation()
  return <output data-testid="address">{pathname + search}</output>
}
const address = () => screen.getByTestId("address").textContent

function open(tab: ObservabilityTab, path = "/observability") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ObservabilityScreen tab={tab} /><Address /></QueryClientProvider>
    </MemoryRouter>,
  )
  return userEvent.setup()
}
const pick = async (user: ReturnType<typeof userEvent.setup>, select: string, option: string) => {
  await user.click(screen.getByRole("combobox", { name: select }))
  await user.click(await screen.findByRole("option", { name: option }))
}
const fact = async (label: string) => (await screen.findByText(label, { selector: "dt" })).nextElementSibling

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => false)
  vi.spyOn(api, "applications").mockResolvedValue({ applications: [{ id: "shop", name: "Shop" } as ApplicationDTO] })
  vi.spyOn(api, "application").mockReturnValue(new Promise(() => {}))
  vi.spyOn(api, "serverHistory").mockResolvedValue({ supported: true, samples: [minuteOf(300, 87), minuteOf(1, 12)] })
  vi.spyOn(api, "deployStats").mockResolvedValue({ deploys: stats })
  vi.spyOn(api, "observabilitySummary").mockResolvedValue({ summary })
  vi.spyOn(api, "requestHistory").mockResolvedValue({ minutes: [{ at: ago(300), requests: 140, p95_ms: 2400 }, { at: ago(5), requests: 32, p95_ms: 80 }, { at: ago(1), requests: 0, p95_ms: null }] })
  vi.spyOn(api, "observabilityRequests").mockResolvedValue({ requests: [request(1, "GET", "/api/databases", 200), request(2, "POST", "/hooks/github", 502)], next_cursor: "" })
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe("Observability", () => {
  it("shows what the server uses now, and its busiest minute", async () => {
    open("Server")
    expect(await screen.findByRole("img", { name: "CPU since 1d ago. The highest was 87%." })).toBeInTheDocument()
    expect(within(screen.getByRole("region", { name: "CPU" })).getByText("12%")).toBeInTheDocument()
    for (const name of ["Memory", "Disk", "Network in", "Network out"]) expect(screen.getByRole("region", { name })).toBeInTheDocument()
    expect(api.serverHistory).toHaveBeenCalledWith(24, expect.anything())
  })

  it("says when new numbers do not come", async () => {
    vi.mocked(api.serverHistory).mockResolvedValue({ supported: true, samples: [minuteOf(120, 5)] })
    open("Server")
    expect(await screen.findByText("New numbers do not come. The last ones are from 2h ago.")).toBeInTheDocument()
  })

  it("tells a server without numbers from one that cannot give them", async () => {
    vi.mocked(api.serverHistory).mockResolvedValue({ supported: false, samples: [] })
    open("Server")
    expect(await screen.findByText(/does not report its CPU/)).toBeInTheDocument()
  })

  it("keeps the time range in the address and between the tabs", async () => {
    const user = open("Server")
    await screen.findByRole("region", { name: "CPU" })
    await pick(user, "Time range", "Last 7 days")
    expect(address()).toBe("/observability?range=7d")
    await waitFor(() => expect(api.serverHistory).toHaveBeenLastCalledWith(168, expect.anything()))
    expect(screen.getByRole("link", { name: "Deploys" })).toHaveAttribute("href", "/observability/deploys?range=7d")
  })

  it("says how deploys went, and names the slowest step", async () => {
    open("Deploys", "/observability/deploys?project=shop")
    expect(await fact("Slowest step")).toHaveTextContent("Build")
    expect(await fact("Longest")).toHaveTextContent("1m 19s")
    expect(screen.getByRole("link", { name: "2" })).toHaveAttribute("href", "/deployments?result=failed&project=shop")
    const rows = within(screen.getByRole("table", { name: "Steps of a deploy" })).getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell").map((cell) => cell.lastElementChild?.textContent))
    expect(rows).toEqual([["1s", "2s", "0"], ["25s", "1m 16s", "2"], ["<1s", "1s", "0"]])
    expect(api.deployStats).toHaveBeenCalledWith({ hours: 24, applicationID: "shop", serviceID: undefined }, expect.anything())
  })

  it("says when no deploy ended", async () => {
    vi.mocked(api.deployStats).mockResolvedValue({ deploys: { ended: 0, failed: 0, typical_ms: 0, longest_ms: 0, steps: [], times: [] } })
    open("Deploys", "/observability/deploys?range=1h")
    expect(await screen.findByText("No deploy ended in the last hour.")).toBeInTheDocument()
  })

  it("does not mix up requests to HostForge with visits, and tells its own failures apart", async () => {
    open("Requests", "/observability/requests")
    expect(await fact("HostForge failed")).toHaveTextContent("3")
    expect(await fact("Refused")).toHaveTextContent("11")
    expect(screen.getByText(/Visits to your apps are not in here\. These numbers and the list cover the last 5,000 requests\. The oldest is from 3h ago\./)).toBeInTheDocument()
    expect(await screen.findByText("502")).toBeInTheDocument()
  })

  it("charts the requests and how long they take", async () => {
    open("Requests", "/observability/requests")
    expect(await screen.findByRole("img", { name: "Requests per minute since 1d ago. The highest was 140." })).toBeInTheDocument()
    expect(within(screen.getByRole("region", { name: "Requests per minute" })).getByText("0", { selector: "strong" })).toBeInTheDocument()
    // A minute without requests has no response time, so the last time stays.
    expect(within(screen.getByRole("region", { name: "Response time" })).getByText("80 ms")).toBeInTheDocument()
  })

  it("filters the requests from the address", async () => {
    const user = open("Requests", "/observability/requests?after=40&range=7d")
    await screen.findByText("502")
    await pick(user, "Result", "HostForge failed")
    await user.type(screen.getByRole("searchbox", { name: "Path" }), "/hooks{Enter}")
    expect(address()).toBe("/observability/requests?range=7d&result=failed&path=%2Fhooks")
    await waitFor(() => expect(api.observabilityRequests).toHaveBeenLastCalledWith(expect.objectContaining({ statusClass: "server_error", path: "/hooks", cursor: undefined, dateFrom: expect.any(String) }), expect.anything()))
    await user.click(screen.getByRole("button", { name: "Clear filters" }))
    expect(address()).toBe("/observability/requests?range=7d")
  })
})
