import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, APIError, type BackupDestinationDTO, type DatabaseBackupDTO, type DatabaseBackupPolicyDTO, type DatabaseExternalConnectionDTO, type DatabaseGatewayEndpointDTO, type DatabaseGatewayOperationDTO, type DatabaseInstanceDTO, type DatabaseOperationDTO, type DatabaseUserDTO, type ServiceDTO } from "@/api"
import ApplicationsApp from "@/applications-app"
import { ThemeProvider } from "@/theme-provider"
import { ToastProvider } from "@/toast-provider"

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const times = { created_at: minutesAgo(9000), updated_at: minutesAgo(9000) }
const application = { id: "shop", name: "Shop", description: "", archived: false, ...times }
const environments = (["Production", "Staging"] as const).map((name) => ({ id: name.toLowerCase(), application_id: "shop", name, slug: name.toLowerCase(), kind: name.toLowerCase() as "production" | "staging", ...times }))
const web = { id: "web", application_id: "shop", service_type: "application", name: "web", ...times } as ServiceDTO
const database = { id: "db", application_id: "shop", service_type: "database", name: "orders-db", stack_kind: "postgresql", stack_label: "PostgreSQL", ...times } as ServiceDTO
const instance: DatabaseInstanceDTO = {
  id: "one", service_id: "db", environment_id: "production", engine_version: "18", docker_container_id: "container", network_alias: "orders-db-production",
  internal_port: 5432, volume_name: "volume", resource_preset: "custom", cpu_limit_millis: 500, memory_limit_bytes: 512 * 1024 ** 2, desired_state: "running", status: "healthy", health_message: "ready", ...times,
}
const operation = (more: Partial<DatabaseOperationDTO>): DatabaseOperationDTO => ({ id: "job", service_id: "db", database_instance_id: "one", operation_type: "backup", status: "running", progress_step: "uploading", progress_percent: 65, ...times, ...more })
const binding = { id: "link", database_instance_id: "one", environment_id: "production", consumer_service_id: "web", variable_key: "DATABASE_URL", replace_existing: false }
const destination = { id: "r2", name: "R2 backups" } as BackupDestinationDTO
const policy: DatabaseBackupPolicyDTO = { database_instance_id: "one", destination_id: "r2", enabled: true, schedule: "0 2 * * *", timezone: "UTC", retention_days: 30, next_scheduled_at: minutesAgo(-300), ...times }
const backup = (more: Partial<DatabaseBackupDTO>) => ({ id: "backup", database_instance_id: "one", destination_id: "r2", trigger_kind: "manual", status: "success", compressed_size: 4 * 1024 ** 2, ...times, ...more }) as DatabaseBackupDTO
const connection: DatabaseExternalConnectionDTO = { id: "laptop", route_id: "route", name: "My laptop", permission_profile: "read_only", status: "active", expires_at: "0001-01-01T00:00:00Z", last_used_at: "0001-01-01T00:00:00Z", cidrs: ["203.0.113.7/32"], current_generation: 1, client_connection_limit: 10, ...times }
const gatewayJob = { id: "gateway-job", operation_type: "create_connection", status: "queued", progress_step: "", progress_percent: 0 } as DatabaseGatewayOperationDTO

const secret = { hostname: "postgres.db.example.com", port: 5432, sslmode: "verify-full", generation: 1, username: "outside", password: "example", database_alias: "orders", url: "postgresql://outside:example@postgres.db.example.com:5432/orders" } as const
const accessWith = (connections: DatabaseExternalConnectionDTO[]) => ({ engine: "postgresql", adapter_available: true, client_ip: "198.51.100.4/32", external_access: { instance, connections } })

type Setup = {
  instances?: DatabaseInstanceDTO[]
  operations?: DatabaseOperationDTO[]
  connected?: boolean
  destinations?: BackupDestinationDTO[]
  policy?: DatabaseBackupPolicyDTO | null
  backups?: DatabaseBackupDTO[]
  sharedPort?: number
  connections?: DatabaseExternalConnectionDTO[]
  users?: DatabaseUserDTO[]
}

function mockServer({ instances = [instance], operations = [], connected = true, destinations = [destination], policy: saved = policy, backups = [], sharedPort, connections = [], users = [] }: Setup = {}) {
  const bindings = { web: [{ service_id: "web", environment_id: "production", branch: "main", auto_deploy: true, active_deployment_id: "", desired_state: "running" as const, ...times }] }
  vi.spyOn(api, "applications").mockResolvedValue({ applications: [application] })
  vi.spyOn(api, "application").mockResolvedValue({ application, environments, services: [web, database], service_bindings: bindings, database_instances: { db: instances } })
  vi.spyOn(api, "service").mockResolvedValue({
    service: database, bindings: [], environment_states: [], database: { service_id: "db", engine: "postgresql", default_version: "18" }, database_instances: instances,
    database_bindings: connected ? { one: [binding] } : {}, database_operations: operations,
    database_credentials: { one: { database_instance_id: "one", database_name: "orders_a1", username: "hf_orders", generation: 1, ...times } },
  })
  vi.spyOn(api, "databaseMetrics").mockResolvedValue({ instance_id: "one", metric: { cpu_percent: 25, memory_bytes: 128 * 1024 ** 2, network_rx_bytes: 1024, network_tx_bytes: 2048, sampled_at: minutesAgo(0) } })
  vi.spyOn(api, "databaseLogs").mockResolvedValue({ instance_id: "one", logs: "database system is ready\n" })
  vi.spyOn(api, "databaseUpgradePreflight").mockResolvedValue({ available: false, ready: false, reason: "catalog_image_current", engine_version: "18", current_image_ref: "a", target_image_ref: "a", backup_max_age_hours: 24 })
  vi.spyOn(api, "backupDestinations").mockResolvedValue({ destinations })
  vi.spyOn(api, "databaseBackupPolicy").mockResolvedValue({ policy: saved })
  vi.spyOn(api, "databaseBackups").mockResolvedValue({ backups })
  vi.spyOn(api, "databaseUsers").mockResolvedValue({ apps: users })
  vi.spyOn(api, "databaseGateway").mockResolvedValue({ engine: "postgresql", adapter_available: true, gateway: sharedPort ? { engine: "postgresql", hostname: "postgres.db.example.com", port: sharedPort, desired_status: "active" } as DatabaseGatewayEndpointDTO : undefined, reserved_hostname: "postgres.db.example.com", expected_ipv4: "203.0.113.1" })
  vi.spyOn(api, "databaseExternalAccess").mockResolvedValue(accessWith(connections))
}

function Address() {
  const { pathname, hash } = useLocation()
  return <p data-testid="address">{pathname + hash}</p>
}

function open(tab = "", environment = "production") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<MemoryRouter initialEntries={[`/projects/shop/${environment}/db${tab}`]}><QueryClientProvider client={client}><ThemeProvider><ToastProvider><ApplicationsApp /><Address /></ToastProvider></ThemeProvider></QueryClientProvider></MemoryRouter>, { reactStrictMode: true })
  return userEvent.setup()
}
const address = () => screen.getByTestId("address").textContent
type User = ReturnType<typeof userEvent.setup>
async function confirm(user: User, name: string, typed?: string) {
  const dialog = within(await screen.findByRole("alertdialog"))
  if (typed) {
    expect(dialog.getByRole("button", { name })).toBeDisabled()
    await user.type(dialog.getByRole("textbox"), typed)
  }
  await user.click(dialog.getByRole("button", { name }))
}

beforeEach(() => mockServer())
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("overview", () => {
  it("shows how to connect, the use against the limits, and the log", async () => {
    open()
    expect(await screen.findByRole("heading", { name: "orders-db" })).toBeInTheDocument()
    expect(screen.getByText("orders-db-production")).toBeInTheDocument()
    expect(screen.getByText("hf_orders")).toBeInTheDocument()
    expect(screen.getByText("Healthy")).toBeInTheDocument()
    // 25% of one core is half of the 0.5 core that this database can use.
    expect(await screen.findByText("50%")).toBeInTheDocument()
    expect(screen.getByText(/It works for every app on this server/)).toBeInTheDocument()
    expect(await screen.findByText("database system is ready")).toBeInTheDocument()
    expect(screen.getByRole("navigation", { name: "Database navigation" })).toHaveTextContent("OverviewBackupsSettings")
  })

  it("has one internal URL to copy, and hides the password until you ask", async () => {
    const url = "postgresql://hf_orders:private-word@orders-db-production:5432/orders_a1"
    const load = vi.spyOn(api, "databasePrivateURL").mockResolvedValue({ url })
    vi.stubGlobal("isSecureContext", true)
    const user = open()
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue()
    expect(await screen.findByText("postgresql://hf_orders:••••••••@orders-db-production:5432/orders_a1")).toBeInTheDocument()
    expect(load).not.toHaveBeenCalled()
    await user.click(screen.getByTitle("Copy: Internal URL"))
    await waitFor(() => expect(write).toHaveBeenCalledWith(url))
    expect(screen.queryByText(url)).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Show: Internal URL" }))
    expect(await screen.findByText(url)).toBeInTheDocument()
  })

  it("shows the running job, not the queued one, and stays healthy during a backup", async () => {
    mockServer({ operations: [operation({ id: "next", operation_type: "restart", status: "queued", progress_percent: 0, created_at: minutesAgo(1) }), operation({})] })
    open()
    expect(await screen.findByText("65%")).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Making a backup" })).toBeInTheDocument()
    expect(screen.getByText("Healthy")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Restart" })).toBeDisabled()
  })

  it("does not call a database ready while its image downloads", async () => {
    mockServer({ instances: [{ ...instance, docker_container_id: "", status: "provisioning" }], operations: [operation({ operation_type: "provision", progress_step: "image_pull" })] })
    open()
    expect(await screen.findByText("Downloading the database image")).toBeInTheDocument()
    expect(screen.queryByText(/^(Running|Ready|Healthy)$/)).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument()
    expect(api.databaseLogs).not.toHaveBeenCalled()
  })

  it("says why the last job failed", async () => {
    mockServer({ instances: [{ ...instance, docker_container_id: "", status: "failed" }], operations: [operation({ operation_type: "provision", status: "failed", error_message: "The setup of the user exited with code 2" })] })
    open()
    expect(await screen.findByText(/The setup of the user exited with code 2/)).toBeInTheDocument()
  })

  it("asks for a fresh backup before an update", async () => {
    vi.mocked(api.databaseUpgradePreflight).mockResolvedValue({ available: true, ready: false, reason: "recent_backup_required", engine_version: "18", current_image_ref: "a", target_image_ref: "b", backup_max_age_hours: 24 })
    open()
    expect(await screen.findByText("Update available for PostgreSQL 18")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Open Backups" })).toHaveAttribute("href", "/projects/shop/production/db/backups")
    expect(screen.queryByRole("button", { name: "Update" })).not.toBeInTheDocument()
  })

  it("stops the database after a confirmation", async () => {
    const stop = vi.spyOn(api, "databaseRuntimeAction").mockResolvedValue({ status: "queued", operation: operation({}) })
    const user = open()
    await user.click(await screen.findByRole("button", { name: "Stop" }))
    expect(stop).not.toHaveBeenCalled()
    await confirm(user, "Stop")
    await waitFor(() => expect(stop).toHaveBeenCalledWith("one", "stop"))
  })

  it("offers a new database in an environment without one", async () => {
    open("", "staging")
    expect(await screen.findByRole("link", { name: "Add a database" })).toHaveAttribute("href", "/projects/shop/services/new?environment=staging&type=database")
  })

  it("restores a deleted database while its data exists", async () => {
    mockServer({ instances: [{ ...instance, status: "deleted", purge_after: minutesAgo(-1000) }] })
    const restore = vi.spyOn(api, "restoreDeletedDatabase").mockResolvedValue({ status: "queued", operations: [] })
    const user = open("/settings")
    await user.click(await screen.findByRole("button", { name: "Restore orders-db" }))
    expect(restore).toHaveBeenCalledWith("db")
    expect(screen.queryByRole("button", { name: "Delete database" })).not.toBeInTheDocument()

    // It still uses space, so nobody has to wait for the date.
    const remove = vi.spyOn(api, "deleteDatabase").mockResolvedValue({ status: "queued", operation: operation({}) })
    await user.click(await screen.findByRole("button", { name: "Delete now" }))
    await confirm(user, "Delete database", "orders-db")
    await waitFor(() => expect(remove).toHaveBeenCalledWith("db", { confirmation: "orders-db", last_backup: false }))
  })
})

describe("backups", () => {
  it("asks for a storage place first", async () => {
    mockServer({ destinations: [], policy: null })
    open("/backups")
    expect(await screen.findByRole("link", { name: "Add backup storage" })).toHaveAttribute("href", "/backups/storage/new")
    expect(screen.queryByRole("button", { name: "Back up now" })).not.toBeInTheDocument()
  })

  it("warns without a schedule, and saves one without cron", async () => {
    mockServer({ policy: null })
    const save = vi.spyOn(api, "saveDatabaseBackupPolicy").mockResolvedValue({ policy })
    const user = open("/backups")
    expect(await screen.findByText("No automatic backups")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Back up now" })).toBeDisabled()
    await user.click(screen.getByRole("switch", { name: /Automatic backups/ }))
    await user.clear(screen.getByLabelText("Keep for (days)"))
    await user.type(screen.getByLabelText("Keep for (days)"), "7")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(save).toHaveBeenCalledWith("one", { enabled: true, schedule: "0 2 * * *", timezone: "UTC", retention_days: 7, destination_id: "r2" }))
  })

  it("makes a backup, and says why when the server refuses", async () => {
    vi.spyOn(api, "createDatabaseBackup").mockRejectedValue(new APIError(429, "database_transfer_rate_limited"))
    const user = open("/backups")
    await user.click(await screen.findByRole("button", { name: "Back up now" }))
    expect(await screen.findByText(/too many|already made many backups/)).toBeInTheDocument()
  })

  it("opens the copy that a backup makes", async () => {
    mockServer({ backups: [backup({})] })
    vi.spyOn(api, "restoreDatabaseBackup").mockResolvedValue({ status: "queued", operation: operation({}), target_instance: { ...instance, id: "two", service_id: "copy" } })
    const user = open("/backups")
    await user.click(await screen.findByRole("button", { name: "Restore as copy" }))
    await confirm(user, "Make the copy")
    await waitFor(() => expect(address()).toBe("/projects/shop/production/copy"))
    expect(api.restoreDatabaseBackup).toHaveBeenCalledWith("backup", { mode: "new_service" })
  })

  it("wants the name before it replaces data", async () => {
    mockServer({ backups: [backup({})] })
    const restore = vi.spyOn(api, "restoreDatabaseBackup").mockResolvedValue({ status: "queued", operation: operation({}) })
    const user = open("/backups")
    await user.click(await screen.findByRole("button", { name: "Replace data" }))
    await confirm(user, "Replace the data", "orders-db")
    await waitFor(() => expect(restore).toHaveBeenCalledWith("backup", { mode: "replace_current", target_instance_id: "one", confirmation: "orders-db" }))
  })

  it("cannot restore a failed backup", async () => {
    mockServer({ backups: [backup({ status: "failed" })] })
    open("/backups")
    expect(await screen.findByRole("button", { name: /^Delete the backup/ })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Restore as copy" })).not.toBeInTheDocument()
  })
})

describe("outside access", () => {
  const only = "Only these IP addresses (optional)"

  it("is off until you turn it on, with a port you choose", async () => {
    const create = vi.spyOn(api, "createDatabaseExternalConnection").mockResolvedValue({ status: "queued", connection, operation: gatewayJob })
    const user = open()
    await user.click(await screen.findByRole("button", { name: "Turn on" }))
    const port = screen.getByLabelText("Port")
    expect(port).toHaveValue("5432")
    await user.clear(port)
    await user.type(port, "80")
    expect(screen.getByRole("button", { name: "Turn on" })).toBeDisabled()
    await user.clear(port)
    await user.type(port, "6000")
    await user.click(screen.getByRole("button", { name: "Turn on" }))
    await waitFor(() => expect(create).toHaveBeenCalledWith("one", expect.objectContaining({ port: 6000 })))
  })

  it("keeps the port of the databases that are open already", async () => {
    mockServer({ sharedPort: 6000 })
    const user = open()
    await user.click(await screen.findByRole("button", { name: "Turn on" }))
    expect(screen.getByLabelText("Port")).toHaveValue("6000")
    expect(screen.getByLabelText("Port")).toBeDisabled()
  })

  it("turns on for everyone, then shows the URL", async () => {
    vi.spyOn(api, "revealDatabaseExternalCredentials").mockResolvedValue(secret)
    const create = vi.spyOn(api, "createDatabaseExternalConnection").mockImplementation(async () => {
      vi.mocked(api.databaseExternalAccess).mockResolvedValue(accessWith([connection]))
      return { status: "queued", connection, operation: gatewayJob }
    })
    const user = open()
    await user.click(await screen.findByRole("button", { name: "Turn on" }))
    expect(screen.getByLabelText(only)).toHaveValue("")
    expect(screen.getByText(/Your address is 198\.51\.100\.4/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Turn on" }))
    expect(await screen.findByText(secret.url)).toBeInTheDocument()
    expect(create).toHaveBeenCalledWith("one", { name: "Outside access", profile: "migration", cidrs: ["0.0.0.0/0", "::/0"], port: 5432, confirm_open_access: true })
  })

  it("can be only for some addresses", async () => {
    const create = vi.spyOn(api, "createDatabaseExternalConnection").mockResolvedValue({ status: "queued", connection, operation: gatewayJob })
    const user = open()
    await user.click(await screen.findByRole("button", { name: "Turn on" }))
    await user.type(screen.getByLabelText(only), "198.51.100.4, 10.0.0.0/8")
    await user.click(screen.getByRole("button", { name: "Turn on" }))
    await waitFor(() => expect(create).toHaveBeenCalledWith("one", expect.objectContaining({ cidrs: ["198.51.100.4/32", "10.0.0.0/8"], confirm_open_access: false })))
  })

  it("shows the URL only when you ask, and hides it again", async () => {
    mockServer({ connections: [connection] })
    const reveal = vi.spyOn(api, "revealDatabaseExternalCredentials").mockResolvedValue(secret)
    const user = open()
    const show = await screen.findByRole("button", { name: "Show: External URL" })
    expect(reveal).not.toHaveBeenCalled()
    await user.click(show)
    expect(await screen.findByText(secret.url)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Hide: External URL" }))
    expect(screen.queryByText(secret.url)).not.toBeInTheDocument()
  })

  it("changes who can connect, and keeps the rest", async () => {
    mockServer({ connections: [connection] })
    const update = vi.spyOn(api, "updateDatabaseExternalConnection").mockResolvedValue({ status: "queued", connection, operation: gatewayJob })
    const user = open()
    await user.click(await screen.findByRole("button", { name: "Change who can connect" }))
    await user.type(screen.getByLabelText(only), ", 10.0.0.0/8")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(update).toHaveBeenCalledWith("laptop", { name: "My laptop", profile: "read_only", cidrs: ["203.0.113.7/32", "10.0.0.0/8"], confirm_open_access: false }))
  })

  it("closes the connection when you turn it off", async () => {
    mockServer({ connections: [connection] })
    const act = vi.spyOn(api, "databaseExternalConnectionAction").mockResolvedValue({ status: "queued", operation: gatewayJob })
    const user = open()
    await user.click(await screen.findByRole("button", { name: "Turn off" }))
    await confirm(user, "Turn off")
    await waitFor(() => expect(act).toHaveBeenCalledWith("laptop", "revoke", { confirmation: "REVOKE EXTERNAL CONNECTION" }))
  })

  it("says why it failed", async () => {
    mockServer({ connections: [{ ...connection, status: "failed", last_error_code: "database_gateway_dns_mismatch" }] })
    open()
    expect(await screen.findByText(/does not point to this server yet/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument()
  })

  it("is only for PostgreSQL", async () => {
    vi.mocked(api.service).mockResolvedValue({ ...await api.service("db"), database: { service_id: "db", engine: "redis", default_version: "8" } })
    open()
    expect(await screen.findByText("Private connection")).toBeInTheDocument()
    expect(screen.queryByText("Outside access")).not.toBeInTheDocument()
  })
})

describe("settings", () => {
  it("disconnects an app that HostForge filled in", async () => {
    const remove = vi.spyOn(api, "deleteDatabaseBinding").mockResolvedValue(undefined as never)
    const user = open("/settings")
    await user.click(await screen.findByRole("button", { name: "Disconnect web" }))
    await confirm(user, "Disconnect")
    await waitFor(() => expect(remove).toHaveBeenCalledWith("link"))
  })

  it("has no form to connect an app, because you copy the URL", async () => {
    mockServer({ connected: false })
    open("/settings")
    expect(await screen.findByRole("button", { name: "Delete database" })).toBeInTheDocument()
    expect(screen.queryByText(/Connect/)).not.toBeInTheDocument()
  })

  it("names the apps to deploy after a new password", async () => {
    const rotate = vi.spyOn(api, "rotateDatabaseCredentials").mockResolvedValue({ status: "queued", operation: operation({}) })
    const user = open("/settings")
    await user.click(await screen.findByRole("button", { name: "Change password" }))
    expect(within(await screen.findByRole("alertdialog")).getByText(/Deploy web after it/)).toBeInTheDocument()
    await confirm(user, "Change password")
    await waitFor(() => expect(rotate).toHaveBeenCalledWith("one"))
  })
})

describe("delete", () => {
  const measured = { ...instance, storage_used_bytes: 1536 * 1024 ** 2 }
  const failedDelete = operation({ id: "gone", database_instance_id: undefined, operation_type: "delete", status: "failed", error_code: "database_last_backup_failed", error_message: "access denied", created_at: minutesAgo(1), updated_at: minutesAgo(1) })
  const mockDelete = () => vi.spyOn(api, "deleteDatabase").mockResolvedValue({ status: "queued", operation: failedDelete })

  it("makes a last backup, says what stops, and needs the name", async () => {
    mockServer({ instances: [measured], users: [{ service_id: "web", service_name: "web", application_id: "shop", application_name: "Shop", environment_id: "production", environment_name: "Production" }, { service_id: "api", service_name: "api", application_id: "other", application_name: "Other", environment_id: "x", environment_name: "Production" }] })
    const remove = mockDelete()
    const user = open("/settings")
    await user.click(await screen.findByRole("button", { name: "Delete database" }))
    expect(await screen.findByText("web and api (Other)")).toBeInTheDocument()
    expect(await screen.findByRole("switch", { name: "Make a last backup first" })).toBeChecked()
    await confirm(user, "Delete and free 1.5 GB", "orders-db")
    await waitFor(() => expect(remove).toHaveBeenCalledWith("db", { confirmation: "orders-db", last_backup: true }))
    await waitFor(() => expect(address()).toBe("/projects/shop/production/db"))
  })

  it("warns that nothing brings the data back without backup storage", async () => {
    mockServer({ instances: [measured], destinations: [], policy: null })
    const remove = mockDelete()
    const user = open("/settings")
    await user.click(await screen.findByRole("button", { name: "Delete database" }))
    expect(await screen.findByText(/You have no backup storage/)).toBeInTheDocument()
    expect(screen.queryByRole("switch")).not.toBeInTheDocument()
    await confirm(user, "Delete and free 1.5 GB", "orders-db")
    await waitFor(() => expect(remove).toHaveBeenCalledWith("db", { confirmation: "orders-db", last_backup: false }))
  })

  it("can stop the database instead", async () => {
    const stop = vi.spyOn(api, "databaseRuntimeAction").mockResolvedValue({ status: "queued", operation: operation({}) })
    const remove = mockDelete()
    const user = open("/settings")
    await user.click(await screen.findByRole("button", { name: "Delete database" }))
    await user.click(await screen.findByRole("button", { name: "Stop it instead" }))
    await waitFor(() => expect(stop).toHaveBeenCalledWith("one", "stop"))
    expect(remove).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument())
  })

  it("shows the steps, also while the last backup runs", async () => {
    mockServer({
      operations: [operation({ operation_type: "backup" }), operation({ id: "gone", database_instance_id: undefined, operation_type: "delete", status: "queued", progress_step: "waiting", progress_percent: 0 })],
      backups: [backup({ status: "running", delete_operation_id: "gone" })],
    })
    open()
    expect(await screen.findByRole("heading", { name: "Deleting the database" })).toBeInTheDocument()
    await waitFor(() => expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(expect.arrayContaining(["Last backup, running", "Close outside access, waiting", "Remove the database, waiting", "Free the space, waiting"])))
  })

  it("deletes nothing when the last backup fails, and lets you choose again", async () => {
    mockServer({ operations: [operation({ status: "failed", error_message: "access denied", created_at: failedDelete.created_at }), failedDelete] })
    const remove = mockDelete()
    const user = open()
    expect(await screen.findByText("The last backup failed, so orders-db is not deleted")).toBeInTheDocument()
    expect(screen.getByText(/access denied/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Delete without a backup" }))
    expect(await screen.findByRole("switch", { name: "Make a last backup first" })).not.toBeChecked()
    await confirm(user, "Delete database", "orders-db")
    await waitFor(() => expect(remove).toHaveBeenCalledWith("db", { confirmation: "orders-db", last_backup: false }))
  })

  it("finishes a delete that stopped halfway", async () => {
    mockServer({ instances: [{ ...instance, desired_state: "deleted", status: "purging" }], operations: [{ ...failedDelete, error_code: "database_volume_purge_failed", error_message: "volume in use" }] })
    const remove = mockDelete()
    const user = open()
    expect(await screen.findByText(/volume in use/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Finish the delete" }))
    await waitFor(() => expect(remove).toHaveBeenCalledWith("db", { confirmation: "orders-db", last_backup: false }))
  })

  it("goes back to the project when the database is gone", async () => {
    mockServer({ instances: [measured], operations: [operation({ operation_type: "delete", database_instance_id: undefined, progress_step: "free_space" })] })
    open()
    expect(await screen.findByRole("heading", { name: "Deleting the database" })).toBeInTheDocument()
    vi.mocked(api.service).mockRejectedValue(new APIError(404, "service_not_found"))
    await waitFor(() => expect(address()).toBe("/projects/shop/production"), { timeout: 5000 })
    expect(await screen.findByText("orders-db is gone. 1.5 GB is free again.")).toBeInTheDocument()
  })
})

describe("the Backups page", () => {
  const left = { ...backup({ id: "last", engine: "postgresql" }), service_name: "old-orders", application_id: "shop", application_name: "Shop", environment_id: "staging", environment_name: "Staging" }

  it("makes a new database from the backup of a deleted one", async () => {
    vi.spyOn(api, "deletedDatabaseBackups").mockResolvedValue({ backups: [left] })
    const restore = vi.spyOn(api, "restoreDatabaseBackup").mockResolvedValue({ status: "queued", operation: operation({}), target_instance: { ...instance, id: "new", service_id: "fresh", environment_id: "staging" } })
    const user = open()
    await user.click((await screen.findAllByRole("link", { name: "Backups" }))[0])
    expect(await screen.findByText("old-orders")).toBeInTheDocument()
    expect(screen.getByText("Shop, Staging")).toBeInTheDocument()
    await user.click(await screen.findByRole("button", { name: "Make a new database" }))
    const name = await screen.findByLabelText("Name")
    expect(name).toHaveValue("old-orders")
    await user.clear(name)
    expect(screen.getByRole("button", { name: "Make the database" })).toBeDisabled()
    await user.type(name, "orders-again")
    await user.click(screen.getByRole("button", { name: "Make the database" }))
    await waitFor(() => expect(restore).toHaveBeenCalledWith("last", { mode: "new_service", name: "orders-again", application_id: "shop", environment_id: "staging" }))
    await waitFor(() => expect(address()).toBe("/projects/shop/staging/fresh"))
  })
})
