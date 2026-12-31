import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ActivityScreen } from "@/activity-screen"
import { api, type ApplicationDTO, type PlatformEventDTO } from "@/api"

const at = "2026-07-01T10:00:00Z"
let lastID = 0
const event = (event_type: string, message: string, change: Partial<PlatformEventDTO> = {}): PlatformEventDTO => ({
  id: ++lastID, event_type, message, status: "success", actor: "operator", created_at: at,
  application_id: "shop", application_name: "Shop", environment_id: "prod", environment_name: "Production", service_id: "web", service_name: "web", service_type: "application", ...change,
})
const database = { service_id: "db", service_name: "db", service_type: "database" } as const

function Address() {
  const { pathname, search } = useLocation()
  return <output data-testid="address">{pathname + search}</output>
}
const address = () => screen.getByTestId("address").textContent

function open(events: PlatformEventDTO[], { path = "/activity", next = "" } = {}) {
  vi.spyOn(api, "applications").mockResolvedValue({ applications: [{ id: "shop", name: "Shop" } as ApplicationDTO] })
  vi.spyOn(api, "application").mockReturnValue(new Promise(() => {}))
  vi.spyOn(api, "events").mockResolvedValue({ events, next_cursor: next })
  render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ActivityScreen /><Address /></QueryClientProvider>
    </MemoryRouter>,
  )
  return userEvent.setup()
}
const asked = () => vi.mocked(api.events).mock.lastCall![0]!

beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); Element.prototype.scrollIntoView = vi.fn(); Element.prototype.hasPointerCapture = vi.fn(() => false) })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe("Activity", () => {
  it.each([
    ["Domain added", event("domain", "Domain added", { detail: "shop.example.com" }), "/projects/shop/prod/web/domains"],
    ["Variable deleted", event("configuration", "Environment variable deleted", { detail: "API_KEY" }), "/projects/shop/prod/web/variables"],
    ["Service settings changed", event("configuration", "Service environment updated", { detail: "main" }), "/projects/shop/prod/web/settings"],
    ["Backup saved", event("database_operation", "Database backup success", database), "/projects/shop/prod/db/backups"],
    ["Backup saved", event("file_backup", "File backup success"), "/projects/shop/prod/web/backups"],
    ["Backup restored", event("file_restore", "File restore success"), "/projects/shop/prod/web/backups"],
    ["Backup schedule changed", event("file_backup_schedule", "File backup schedule updated"), "/projects/shop/prod/web/backups"],
    ["Scheduled job added", event("scheduled_job", "Scheduled job added", { detail: "Cleanup" }), "/projects/shop/prod/web/jobs"],
    ["Outside access turned on", event("database_external_access", "Database create connection success", database), "/projects/shop/prod/db"],
    ["Service created", event("service", "Service created", { environment_id: "", environment_name: "" }), "/projects/shop/services/web"],
    ["Backup bucket added", event("database_backup_storage", "Backup destination connected", { application_id: "", detail: "Offsite:my-bucket" }), "/backups"],
    ["Routes synced", event("configuration", "Caddy routes synchronized", { application_id: "" }), "/health"],
    ["Platform domain changed", event("configuration", "Platform domain changed", { application_id: "" }), "/settings/address"],
    ["App keeps crashing", event("app_health", "App keeps crashing", { status: "failed", detail: "It ran out of memory." }), "/projects/shop/prod/web/logs"],
    ["Disk is almost full", event("server_disk", "Disk is almost full", { application_id: "", status: "failed" }), "/health"],
    ["Notification channel added", event("configuration", "Notification channel added", { application_id: "", detail: "ops" }), "/settings/notifications"],
    ["GitHub account linked", event("access", "GitHub account linked", { application_id: "", detail: "octo" }), "/settings/access"],
  ])("says %s and opens the thing it is about", async (title, item, href) => {
    open([item])
    expect(await screen.findByRole("link", { name: title })).toHaveAttribute("href", href)
  })

  it("shows what failed and why, without IDs or who did it", async () => {
    const id = "0123456789abcdef0123456789abcdef"
    open([event("database_operation", "Database backup failed", { ...database, status: "failed", detail: id, error_code: "database_disk_pressure" })])
    const row = within(await screen.findByRole("listitem"))
    expect(row.getByText("Backup failed")).toBeInTheDocument()
    expect(row.getByText("Failed")).toBeInTheDocument()
    expect(row.getByText("Shop / db, Production")).toBeInTheDocument()
    expect(row.getByText("The server said: database disk pressure.")).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(id)
    expect(document.body).not.toHaveTextContent("operator")
  })

  it("says in words why a backup of files failed", async () => {
    open([event("file_backup", "File backup failed", { status: "failed", error_code: "file_backup_disk_full" })])
    const row = within(await screen.findByRole("listitem"))
    expect(row.getByText("Backup failed")).toBeInTheDocument()
    expect(row.getByText(/too little free disk space/)).toBeInTheDocument()
  })

  it("says why an app has a problem, and does not call it failed work", async () => {
    open([event("app_health", "App keeps crashing", { status: "failed", detail: "It ran out of memory." })])
    const row = within(await screen.findByRole("listitem"))
    expect(row.getByText("Problem")).toBeInTheDocument()
    expect(row.queryByText("Failed")).not.toBeInTheDocument()
    expect(row.getByText("It ran out of memory.")).toBeInTheDocument()
  })

  it("does not link to a deleted project", async () => {
    open([event("database", "Database deleted", { ...database, service_type: undefined, application_deleted: true, status: "deleted", detail: "db" })])
    expect(await screen.findByText("Database deleted")).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Database deleted" })).not.toBeInTheDocument()
  })

  it("puts the events under their day", async () => {
    open([event("domain", "Domain added", { created_at: new Date().toISOString() }), event("domain", "Domain removed")])
    expect(within(await screen.findByRole("region", { name: "Today" })).getAllByRole("listitem")).toHaveLength(1)
    expect(within(screen.getByRole("region", { name: /1 July|July 1/ })).getByText("Domain removed")).toBeInTheDocument()
  })

  it("keeps the filters in the address and asks the server", async () => {
    const user = open([], { path: "/activity?project=shop&after=90" })
    expect(await screen.findByText("Nothing matches these filters.")).toBeInTheDocument()
    expect(asked()).toMatchObject({ feed: "activity", applicationID: "shop", cursor: "90" })

    await user.click(screen.getByRole("combobox", { name: "Type" }))
    await user.click(await screen.findByRole("option", { name: "Backups" }))
    await user.click(screen.getByRole("combobox", { name: "Result" }))
    await user.click(await screen.findByRole("option", { name: "Failed" }))
    expect(address()).toBe("/activity?project=shop&type=backups&result=failed")
    await waitFor(() => expect(asked()).toMatchObject({ applicationID: "shop", group: "backups", result: "failed", cursor: undefined }))

    await user.click(screen.getAllByRole("button", { name: "Clear filters" })[0])
    expect(address()).toBe("/activity")
  })

  it("opens older events", async () => {
    const user = open([event("domain", "Domain added")], { next: "41" })
    await user.click(await screen.findByRole("button", { name: "Older" }))
    expect(address()).toBe("/activity?after=41")
    expect(screen.getByRole("button", { name: "Newest" })).toBeInTheDocument()
  })
})
