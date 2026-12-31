import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, APIError, type AppWithFilesDTO, type BackupDestinationDTO, type FileBackupDTO, type ListedDatabaseDTO } from "@/api"
import { BackupStorageScreen } from "@/backup-storage-screen"
import { BackupsScreen } from "@/backups-screen"
import { ToastProvider } from "@/toast-provider"

const hours = (count: number) => new Date(Date.now() + count * 3_600_000).toISOString()

const database = (name: string, change: Partial<ListedDatabaseDTO> = {}): ListedDatabaseDTO => ({
  instance_id: name, service_id: name, service_name: name, engine: "postgresql", engine_version: "18",
  application_id: "shop", application_name: "Shop", environment_id: "production", environment_name: "Production",
  desired_state: "running", status: "healthy", storage_used_bytes: 1, created_at: hours(-90), outside_access: false,
  last_backup: { status: "success", created_at: hours(-3) },
  backup_schedule: "0 2 * * *", backup_timezone: "UTC", backup_destination: "Main bucket", next_backup_at: hours(5), ...change,
})
const bare = database("bare", { last_backup: undefined, backup_schedule: undefined, backup_timezone: undefined, backup_destination: undefined, next_backup_at: undefined })
const failing = database("failing", { last_backup: { status: "failed", created_at: hours(-1) } })

const uploads: AppWithFilesDTO = {
  service_id: "web", service_name: "web", application_id: "shop", application_name: "Shop", environment_id: "production", environment_name: "Production",
  folders: [{ path: "/data", size_bytes: 40 * 1024 ** 2 }, { path: "/uploads", size_bytes: 2 * 1024 ** 2 }],
}

const account = "0123456789abcdef0123456789abcdef"
const place: BackupDestinationDTO = {
  id: "main", name: "Main bucket", provider: "r2", endpoint: `https://${account}.r2.cloudflarestorage.com`, region: "auto", bucket: "backups", object_prefix: "hostforge", path_style: false,
  last_test_status: "success", last_tested_at: hours(-2), created_at: hours(-90), updated_at: hours(-2),
}

function show(page: ReactNode) {
  render(
    <MemoryRouter initialEntries={["/here"]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>{page}<Address /></ToastProvider></QueryClientProvider>
    </MemoryRouter>,
  )
  return userEvent.setup()
}

function Address() {
  return <output data-testid="address">{useLocation().pathname}</output>
}

const table = async (name: string) => within(await screen.findByRole("table", { name }))
const row = async (name: string) => within((await screen.findByRole("link", { name })).closest("tr")!)

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => false)
  vi.spyOn(api, "databases").mockResolvedValue({ databases: [database("safe"), bare, failing] })
  vi.spyOn(api, "fileBackups").mockResolvedValue({ apps: [], deleted: [] })
  vi.spyOn(api, "backupDestinations").mockResolvedValue({ destinations: [place] })
  vi.spyOn(api, "deletedDatabaseBackups").mockResolvedValue({ backups: [] })
  vi.spyOn(api, "applications").mockResolvedValue({ applications: [] })
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe("Backups", () => {
  it("puts a failed backup first, then a database without a schedule", async () => {
    show(<BackupsScreen />)
    const names = (await table("Databases and app files")).getAllByRole("rowheader").map((cell) => cell.textContent)
    expect(names.map((name) => ["failing", "bare", "safe"].find((item) => name?.includes(item)))).toEqual(["failing", "bare", "safe"])
    expect(screen.getByText("2 of 3 need attention")).toBeInTheDocument()

    const good = await row("safe")
    for (const text of ["Saved", "in 5h", "Every day at 02:00 (UTC)", "Main bucket"]) expect(good.getByText(text)).toBeInTheDocument()
    expect(good.getByRole("link", { name: "safe" })).toHaveAttribute("href", "/projects/shop/production/safe/backups")
    expect((await row("bare")).getByRole("link", { name: /Set a backup schedule for bare/ })).toHaveAttribute("href", "/projects/shop/production/bare/backups")
    // Only the backups of deleted databases need the projects.
    expect(api.applications).not.toHaveBeenCalled()
  })

  it("has the files of apps in the same list", async () => {
    vi.mocked(api.fileBackups).mockResolvedValue({ apps: [uploads], deleted: [] })
    show(<BackupsScreen />)
    const names = (await table("Databases and app files")).getAllByRole("rowheader").map((cell) => cell.textContent)
    expect(names[2]).toBe("webFiles, 42 MB")
    expect(names[3]).toContain("safe")
    expect(screen.getByText("3 of 4 need attention")).toBeInTheDocument()
    expect((await row("web")).getByRole("link", { name: /Set a backup schedule for web/ })).toHaveAttribute("href", "/projects/shop/production/web/backups")
  })

  it("keeps the files of a deleted app in reach", async () => {
    vi.mocked(api.fileBackups).mockResolvedValue({ apps: [], deleted: [{ id: "old", service_name: "blog", application_name: "Old site", environment_name: "Production", status: "success", folders: ["/data"], stored_size: 1024, created_at: hours(-3), expires_at: hours(90) } as FileBackupDTO] })
    show(<BackupsScreen />)
    const list = await table("Files of deleted apps")
    expect(list.getByText("Old site, Production")).toBeInTheDocument()
    expect(list.getByRole("link", { name: /^Download the files of blog/ })).toHaveAttribute("href", "/api/file-backups/old/download")
    expect(list.getByRole("button", { name: /^Delete the backup of blog/ })).toBeEnabled()
  })

  it("says what backups need, with one button", async () => {
    vi.mocked(api.backupDestinations).mockResolvedValue({ destinations: [] })
    show(<BackupsScreen />)
    expect(await screen.findByText(/outside this server/)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Add a bucket" })).toHaveAttribute("href", "/backups/storage/new")
  })

  it("tests a bucket and shows that it failed", async () => {
    const test = vi.spyOn(api, "testBackupDestination").mockImplementation(async () => {
      vi.mocked(api.backupDestinations).mockResolvedValue({ destinations: [{ ...place, last_test_status: "failed" }] })
      throw new APIError(502, "backup_destination_test_failed")
    })
    const user = show(<BackupsScreen />)
    const storage = await table("Where backups go")
    expect(storage.getByText("Works")).toBeInTheDocument()
    await user.click(storage.getByRole("button", { name: "Test Main bucket" }))
    expect(test).toHaveBeenCalledWith("main")
    expect(await storage.findByText("Failed")).toBeInTheDocument()
    expect(screen.getByText(/Check the bucket and its keys/)).toBeInTheDocument()
  })

  it("explains why a bucket in use stays", async () => {
    vi.spyOn(api, "deleteBackupDestination").mockRejectedValue(new APIError(409, "delete_backup_destination_failed"))
    const user = show(<BackupsScreen />)
    await user.click((await table("Where backups go")).getByRole("button", { name: "Remove Main bucket" }))
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remove" }))
    expect(await screen.findByText(/A schedule or a backup still uses it/)).toBeInTheDocument()
  })
})

describe("Bucket for backups", () => {
  const fill = async (user: ReturnType<typeof show>, values: Record<string, string>) => {
    for (const [label, value] of Object.entries(values)) {
      await user.clear(screen.getByLabelText(label, { selector: "input" }))
      await user.type(screen.getByLabelText(label, { selector: "input" }), value)
    }
  }

  it("adds R2 with four values and goes back", async () => {
    const create = vi.spyOn(api, "createBackupDestination").mockResolvedValue({ destination: place })
    const user = show(<BackupStorageScreen />)
    const add = screen.getByRole("button", { name: "Test and add" })
    await fill(user, { Bucket: "backups", "Cloudflare account ID": "short", "Access key ID": "test-id", "Secret access key": "test-secret" })
    expect(screen.getByText("It has 32 letters and numbers.")).toBeInTheDocument()
    expect(add).toBeDisabled()
    await fill(user, { "Cloudflare account ID": account })
    await user.click(add)
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: "Cloudflare R2", provider: "r2", bucket: "backups", account_id: account, endpoint: "", object_prefix: "hostforge", access_key_id: "test-id", secret_access_key: "test-secret" }))
    await waitFor(() => expect(screen.getByTestId("address")).toHaveTextContent("/backups"))
  })

  it("works out the endpoint of Amazon S3, and says what is wrong", async () => {
    const create = vi.spyOn(api, "createBackupDestination").mockRejectedValue(new APIError(502, "backup_destination_test_failed"))
    const user = show(<BackupStorageScreen />)
    await user.click(screen.getByRole("radio", { name: /^S3/ }))
    await fill(user, { Bucket: "backups", Region: "eu-west-1", "Access key ID": "test-id", "Secret access key": "test-secret" })
    await user.click(screen.getByRole("button", { name: "Test and add" }))
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ provider: "s3", region: "eu-west-1", endpoint: "https://s3.eu-west-1.amazonaws.com", server_side_encryption: "" }))
    expect(await screen.findByText("The bucket was not saved")).toBeInTheDocument()
    expect(screen.getByText(/could not write, read and delete a test file/)).toBeInTheDocument()
  })

  it("keeps the saved keys when they stay empty", async () => {
    const update = vi.spyOn(api, "updateBackupDestination").mockResolvedValue({ destination: place })
    const user = show(<BackupStorageScreen id="main" />)
    expect(await screen.findByLabelText("Bucket", { selector: "input" })).toHaveValue("backups")
    expect(screen.getByLabelText("Cloudflare account ID")).toHaveValue(account)
    await fill(user, { Bucket: "other" })
    await user.click(screen.getByRole("button", { name: "Test and save" }))
    expect(update).toHaveBeenCalledWith("main", expect.objectContaining({ bucket: "other", endpoint: "" }))
    expect(update.mock.calls[0][1]).not.toHaveProperty("secret_access_key")
    expect(update.mock.calls[0][1]).not.toHaveProperty("access_key_id")
  })
})
