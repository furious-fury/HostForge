import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, APIError, type BackupDestinationDTO, type FileBackupDTO, type FileBackupScheduleDTO, type FileFolderDTO, type FileRestoreDTO, type ServiceDTO } from "@/api"
import ApplicationsApp from "@/applications-app"
import { spaceForBackups } from "@/lib/file-backups"
import { ThemeProvider } from "@/theme-provider"
import { ToastProvider } from "@/toast-provider"

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const times = { created_at: minutesAgo(9000), updated_at: minutesAgo(9000) }
const application = { id: "shop", name: "Shop", description: "", archived: false, ...times }
const production = { id: "production", application_id: "shop", name: "Production", slug: "production", kind: "production" as const, ...times }
const web = { id: "web", application_id: "shop", service_type: "application", name: "web", repo_url: "https://github.com/acme/shop.git", runtime: "auto", ...times } as ServiceDTO
const megabytes = (count: number) => count * 1024 ** 2
const schedule: FileBackupScheduleDTO = { destination_id: "r2", enabled: true, schedule: "0 2 * * *", timezone: "UTC", retention_days: 7, next_scheduled_at: minutesAgo(-300) }
const backup = (more: Partial<FileBackupDTO> = {}): FileBackupDTO => ({ id: "good", service_id: "web", service_name: "web", application_id: "shop", application_name: "Shop", environment_id: "production", environment_name: "Production", destination_id: "r2", status: "success", trigger_kind: "scheduled", folders: ["/data"], files_size: megabytes(42), stored_size: megabytes(9), created_at: minutesAgo(600), ...more })
const restore = (more: Partial<FileRestoreDTO>): FileRestoreDTO => ({ id: "restore", backup_id: "good", safety_backup_id: "", status: "running", step: "download", backup_created_at: minutesAgo(600), created_at: minutesAgo(1), ...more })

type Setup = { schedule?: FileBackupScheduleDTO | null; folders?: FileFolderDTO[]; backups?: FileBackupDTO[]; lastRestore?: FileRestoreDTO; places?: BackupDestinationDTO[]; hasFiles?: boolean; service?: Partial<ServiceDTO> }

function mockServer({ schedule: saved = schedule, folders = [{ path: "/data", size_bytes: megabytes(42) }], backups = [], lastRestore, places = [{ id: "r2", name: "R2 backups" } as BackupDestinationDTO], hasFiles = true, service = {} }: Setup = {}) {
  const app = { ...web, ...service }
  const bindings = [{ service_id: "web", environment_id: "production", branch: "main", auto_deploy: true, active_deployment_id: "", desired_state: "running" as const, ...times }]
  vi.spyOn(api, "applications").mockResolvedValue({ applications: [application] })
  vi.spyOn(api, "application").mockResolvedValue({ application, environments: [production], services: [app], service_bindings: { web: bindings }, database_instances: {} })
  vi.spyOn(api, "service").mockResolvedValue({ service: app, bindings, environment_states: [], has_files_to_back_up: hasFiles })
  vi.spyOn(api, "deployments").mockResolvedValue({ deployments: [], next_cursor: "" })
  vi.spyOn(api, "systemStatus").mockResolvedValue({ version: "v1", checks: [] })
  vi.spyOn(api, "backupDestinations").mockResolvedValue({ destinations: places })
  vi.spyOn(api, "appFileBackups").mockResolvedValue({ schedule: saved, folders, backups, last_restore: lastRestore ?? null })
}

function open(tab = "/backups") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<MemoryRouter initialEntries={[`/projects/shop/production/web${tab}`]}><QueryClientProvider client={client}><ThemeProvider><ToastProvider><ApplicationsApp /></ToastProvider></ThemeProvider></QueryClientProvider></MemoryRouter>)
  return userEvent.setup()
}
const tray = async (name: string) => within(await screen.findByRole("region", { name }))

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  mockServer()
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe("the Backups tab of an app", () => {
  it("is there only for an app with files", async () => {
    open("/logs")
    const tabs = within(await screen.findByRole("navigation", { name: "Service navigation" }))
    expect(tabs.getByRole("link", { name: "Backups" })).toHaveAttribute("href", "/projects/shop/production/web/backups")
  })

  it("is not there for other apps", async () => {
    mockServer({ hasFiles: false })
    open("/logs")
    const tabs = within(await screen.findByRole("navigation", { name: "Service navigation" }))
    expect(tabs.queryByRole("link", { name: "Backups" })).not.toBeInTheDocument()
  })

  it("shows what is backed up, how much space it takes, and starts a backup", async () => {
    const start = vi.spyOn(api, "createFileBackup").mockResolvedValue({ status: "queued" })
    const user = open()
    await screen.findByText("/data")
    const summary = await tray("File backups")
    for (const text of ["Up to 42 MB", "7 backups, up to 294 MB"]) expect(summary.getByText(text)).toBeInTheDocument()
    expect(screen.queryByText("No automatic backups")).not.toBeInTheDocument()
    await user.click(summary.getByRole("button", { name: "Back up now" }))
    expect(start).toHaveBeenCalledWith("web", "production")
  })

  it("says how much space a schedule can take before it is saved", async () => {
    mockServer({ schedule: null })
    const save = vi.spyOn(api, "saveFileBackupSchedule").mockResolvedValue({ status: "saved" })
    const user = open()
    expect(await screen.findByText("No automatic backups")).toBeInTheDocument()
    expect((await tray("File backups")).getByRole("button", { name: "Back up now" })).toBeDisabled()
    const form = await tray("Schedule")
    await user.click(form.getByRole("switch", { name: "Automatic backups" }))
    expect(form.getByText(/The bucket keeps 30 backups, up to 1.2 GB/)).toBeInTheDocument()
    await user.clear(form.getByLabelText("Keep for (days)"))
    await user.type(form.getByLabelText("Keep for (days)"), "7")
    expect(form.getByText(/The bucket keeps 7 backups, up to 294 MB/)).toBeInTheDocument()
    await user.click(form.getByRole("button", { name: "Save" }))
    expect(save).toHaveBeenCalledWith("web", "production", { destination_id: "r2", enabled: true, schedule: "0 2 * * *", timezone: "UTC", retention_days: 7 })
  })

  it("replaces the files only after the name of the app", async () => {
    mockServer({ backups: [backup()], folders: [{ path: "/data" }, { path: "/uploads" }] })
    const replace = vi.spyOn(api, "restoreFileBackup").mockResolvedValue({ status: "queued" })
    const user = open()
    const list = await tray("All backups")
    expect(list.getByRole("link", { name: /^Download the files of web/ })).toHaveAttribute("href", "/api/file-backups/good/download")
    await user.click(list.getByRole("button", { name: "Replace files" }))
    const dialog = within(screen.getByRole("alertdialog", { name: "Replace the files of web?" }))
    expect(dialog.getByText(/first backs up the files you have now.*no copy of \/uploads, so nothing changes there/)).toBeInTheDocument()
    expect(dialog.getByRole("button", { name: "Replace files" })).toBeDisabled()
    await user.type(dialog.getByRole("textbox"), "web")
    await user.click(dialog.getByRole("button", { name: "Replace files" }))
    expect(replace).toHaveBeenCalledWith("good", "web")
  })

  it("shows how far a restore is, and lets nothing else start", async () => {
    mockServer({ backups: [backup()], lastRestore: restore({}) })
    open()
    const running = await tray("Replacing the files")
    expect(running.getByText("Get the backup").closest("li")).toHaveAttribute("aria-current", "step")
    expect(screen.getByRole("button", { name: "Back up now" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Replace files" })).toBeDisabled()
  })

  it("says in words why a backup or a restore failed", async () => {
    mockServer({ backups: [backup({ status: "failed", error_code: "file_backup_upload_failed" })], lastRestore: restore({ status: "failed", error_code: "file_restore_download_failed" }) })
    open()
    expect(await screen.findByText("The files were not replaced")).toBeInTheDocument()
    expect(screen.getByText(/could not read the whole backup from the bucket. It changed nothing/)).toBeInTheDocument()
    expect(screen.getByText(/The upload to the bucket stopped before its end/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Replace files" })).not.toBeInTheDocument()
  })

  it("says why a backup was not deleted", async () => {
    mockServer({ backups: [backup()] })
    vi.spyOn(api, "deleteFileBackup").mockRejectedValue(new APIError(502, "file_backup_bucket_failed"))
    const user = open()
    await user.click(await screen.findByRole("button", { name: /^Delete the backup of web/ }))
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }))
    expect(await screen.findByText(/The bucket did not delete the file/)).toBeInTheDocument()
  })

  it("asks for a bucket first", async () => {
    mockServer({ places: [], schedule: null })
    open()
    expect(await screen.findByRole("link", { name: "Add a bucket" })).toHaveAttribute("href", "/backups/storage/new")
    expect(screen.queryByRole("region", { name: "Schedule" })).not.toBeInTheDocument()
  })

  it("says that a Compose app has no backups yet", async () => {
    mockServer({ service: { runtime: "compose" }, folders: [], schedule: null })
    open()
    expect(await screen.findByText(/cannot back up the files of a Docker Compose app yet/)).toBeInTheDocument()
  })

  it("keeps the old backups in reach when the folder is gone", async () => {
    mockServer({ folders: [], backups: [backup()] })
    open()
    expect(await screen.findByText(/This app has no files to back up here/)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /^Download/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Replace files" })).toBeDisabled()
  })
})

it("counts the backups that exist at the same time", () => {
  expect(spaceForBackups("0 */6 * * *", 7, megabytes(1))).toBe("28 backups, up to 28 MB")
  expect(spaceForBackups("0 2 * * 1", 7, megabytes(1))).toBe("1 backup, up to 1.0 MB")
  expect(spaceForBackups("0 2 * * *", 3)).toBe("3 backups")
  expect(spaceForBackups("0 * * * *", 3)).toBe("72 backups")
  expect(spaceForBackups("15 3 1 * *", 3)).toBeUndefined()
})
