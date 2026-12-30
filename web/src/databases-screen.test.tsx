import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, type ApplicationDTO, type ListedDatabaseDTO } from "@/api"
import { DatabasesScreen } from "@/databases-screen"

const at = new Date(Date.now() - 3 * 3_600_000).toISOString()

const orders: ListedDatabaseDTO = {
  instance_id: "orders-1", service_id: "orders", service_name: "orders", engine: "postgresql", engine_version: "18",
  application_id: "shop", application_name: "Shop", environment_id: "production", environment_name: "Production",
  desired_state: "running", status: "healthy", storage_used_bytes: 5 * 1024 ** 2, created_at: at,
  last_backup: { status: "success", created_at: at }, backup_schedule: "0 2 * * *", outside_access: true,
}
const cache: ListedDatabaseDTO = {
  ...orders, instance_id: "cache-1", service_id: "cache", service_name: "cache", engine: "redis", engine_version: "8.8",
  application_id: "blog", application_name: "Blog", environment_id: "staging", environment_name: "Staging",
  storage_used_bytes: 0, last_backup: undefined, backup_schedule: undefined, outside_access: false,
}

const project = (id: string, name: string, archived = false) => ({ id, name, description: "", archived, created_at: at, updated_at: at }) as ApplicationDTO

function open(databases = [orders, cache], projects = [project("shop", "Shop"), project("blog", "Blog"), project("old", "Old", true)]) {
  vi.spyOn(api, "databases").mockResolvedValue({ databases })
  vi.spyOn(api, "applications").mockResolvedValue({ applications: projects })
  return show()
}

function Address() {
  const { pathname, search } = useLocation()
  return <output data-testid="address">{pathname + search}</output>
}

function show() {
  render(
    <MemoryRouter initialEntries={["/databases"]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><DatabasesScreen /><Address /></QueryClientProvider>
    </MemoryRouter>,
  )
  return userEvent.setup()
}

const row = async (name: string) => within((await screen.findByRole("link", { name })).closest("tr")!)

beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); Element.prototype.scrollIntoView = vi.fn(); Element.prototype.hasPointerCapture = vi.fn(() => false) })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe("All databases", () => {
  it("shows what each database does and when it was backed up", async () => {
    open()
    const good = await row("orders")
    expect(good.getByRole("link", { name: "orders" })).toHaveAttribute("href", "/projects/shop/production/orders")
    for (const text of ["PostgreSQL 18", "Shop", "Production", "Healthy", "5.0 MB", "Saved", "Every day at 02:00", "On"]) expect(good.getByText(text)).toBeInTheDocument()

    const bare = await row("cache")
    for (const text of ["Redis 8.8", "Blog", "Staging", "Not yet", "None yet", "Off"]) expect(bare.getByText(text)).toBeInTheDocument()
    expect(bare.getByRole("link", { name: "Set a backup schedule for cache, Staging" })).toHaveAttribute("href", "/projects/blog/staging/cache/backups")
  })

  it("never shows a database as healthy while it changes", async () => {
    open([{ ...orders, current_operation: "delete" }, { ...cache, current_operation: "backup" }, { ...cache, instance_id: "off", service_name: "halted", status: "stopped" }])
    const deleting = await row("orders")
    expect(deleting.getByText("Deleting")).toBeInTheDocument()
    expect(deleting.queryByText("Healthy")).not.toBeInTheDocument()
    expect((await row("cache")).getByText("Healthy")).toBeInTheDocument()
    expect((await row("halted")).getByText("Stopped")).toBeInTheDocument()
  })

  it("filters by text and engine", async () => {
    const user = open()
    await user.type(await screen.findByRole("searchbox", { name: "Search databases" }), "blog")
    expect(screen.getByText("1 of 2")).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "orders" })).not.toBeInTheDocument()

    await user.click(screen.getByRole("combobox", { name: "Engine" }))
    await user.click(await screen.findByRole("option", { name: "PostgreSQL" }))
    expect(screen.getByText("No database matches.")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Show all databases" }))
    expect(screen.getByRole("link", { name: "orders" })).toBeInTheDocument()
  })

  it("asks for the project before it opens the form", async () => {
    const user = open()
    await waitFor(() => expect(screen.getByRole("button", { name: "Add database" })).toBeEnabled())
    await user.click(screen.getByRole("button", { name: "Add database" }))
    await user.click(await screen.findByRole("combobox", { name: "Project" }))
    expect(screen.queryByRole("option", { name: "Old" })).not.toBeInTheDocument()
    await user.click(await screen.findByRole("option", { name: "Blog" }))
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(screen.getByTestId("address")).toHaveTextContent("/projects/blog/services/new?type=database"))
  })

  it("skips the question without a choice", async () => {
    open([], [project("shop", "Shop")])
    expect(await screen.findByRole("link", { name: "Add database" })).toHaveAttribute("href", "/projects/shop/services/new?type=database")
    expect(screen.getByText(/No databases yet/)).toBeInTheDocument()
  })

  it("starts with a project when there is none", async () => {
    open([], [])
    expect(await screen.findByRole("link", { name: "New project" })).toHaveAttribute("href", "/projects/new")
  })

  it("says that the list did not load, and tries again", async () => {
    vi.spyOn(api, "applications").mockResolvedValue({ applications: [] })
    vi.spyOn(api, "databases").mockRejectedValueOnce(new Error("down")).mockResolvedValue({ databases: [orders] })
    const user = show()
    await user.click(await screen.findByRole("button", { name: /again/i }))
    expect(await screen.findByRole("link", { name: "orders" })).toBeInTheDocument()
  })
})
