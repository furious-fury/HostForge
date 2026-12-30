import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, describe, expect, it, vi } from "vitest"

import { APIError, api, type ApplicationDTO, type EnvironmentDTO, type ServiceDTO } from "@/api"
import { AddServiceScreen } from "@/add-service-screen"
import { ToastProvider } from "@/toast-provider"

const application: ApplicationDTO = {
  id: "app-1",
  name: "Payments",
  description: "Payment services",
  archived: false,
  created_at: "2026-07-01T00:00:00Z",
  updated_at: "2026-07-01T00:00:00Z",
}

const environment: EnvironmentDTO = {
  id: "env-production",
  application_id: application.id,
  name: "Production",
  slug: "production",
  kind: "production",
  created_at: "2026-07-01T00:00:00Z",
  updated_at: "2026-07-01T00:00:00Z",
}

const service: ServiceDTO = {
  service_type: "application",
  id: "service-api",
  application_id: application.id,
  name: "API",
  repo_url: "https://github.com/acme/payments",
  stack_kind: "node_vite",
  stack_label: "Node.js · Vite",
  github_installation_id: 42,
  root_directory: "",
  runtime: "auto",
  install_cmd: "",
  build_cmd: "",
  start_cmd: "",
  internal_port: 3000,
  health_check_path: "/health",
  created_at: "2026-07-01T00:00:00Z",
  updated_at: "2026-07-01T00:00:00Z",
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/projects/app-1/services/new?type=database"]}>
        <ToastProvider><AddServiceScreen projectID={application.id} /></ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function mockApplication() {
  return vi.spyOn(api, "application").mockResolvedValue({ application, environments: [environment], services: [], service_bindings: {} })
}

function mockDatabaseCatalog() {
  vi.spyOn(api, "databaseEngines").mockResolvedValue({
    engines: [{
      id: "postgresql", name: "PostgreSQL", description: "Relational database", category: "Relational",
      versions: [{ version: "18", default: true, provisioning_available: true }], internal_port: 5432,
      connection_variable: "DATABASE_URL", minimum_memory_bytes: 512 * 1024 * 1024, public_access_available: false,
    }],
    resource_presets: [{ id: "development", name: "Development", description: "Low traffic", cpu_limit_millis: 500, memory_limit_bytes: 512 * 1024 * 1024 }],
    networking: { scope: "hostforge_environment", public_access_available: false },
  })
  vi.spyOn(api, "backupDestinations").mockResolvedValue({ destinations: [] })
}

afterEach(() => vi.restoreAllMocks())

describe("add a database", () => {
  it("opens the private database wizard without requiring GitHub", async () => {
    const user = userEvent.setup()
    mockApplication()
    const github = vi.spyOn(api, "githubInstallations")
    vi.spyOn(api, "databaseEngines").mockResolvedValue({
      engines: [{
        id: "postgresql",
        name: "PostgreSQL",
        description: "Relational database",
        category: "Relational",
        versions: [{ version: "18", default: true, provisioning_available: true }],
        internal_port: 5432,
        connection_variable: "DATABASE_URL",
        minimum_memory_bytes: 512 * 1024 * 1024,
        public_access_available: false,
      }],
      resource_presets: [{
        id: "development",
        name: "Development",
        description: "Low traffic",
        cpu_limit_millis: 500,
        memory_limit_bytes: 512 * 1024 * 1024,
      }, {
        id: "custom",
        name: "Custom",
        description: "Choose exact limits",
        cpu_limit_millis: 0,
        memory_limit_bytes: 0,
      }],
      resource_capacity: {
        available: true,
        cpu_total_millis: 4000,
        cpu_allocated_millis: 0,
        cpu_reserve_millis: 400,
        cpu_available_millis: 3600,
        memory_total_bytes: 4 * 1024 ** 3,
        memory_allocated_bytes: 0,
        memory_reserve_bytes: 1024 ** 3,
        memory_available_bytes: 3 * 1024 ** 3,
      },
      networking: { scope: "hostforge_environment", public_access_available: false },
    })

    renderScreen()

    expect(await screen.findByText("Environment isolation")).toBeInTheDocument()
    expect(screen.getByRole("img", { name: "PostgreSQL database icon" })).toHaveAttribute("src", "/db/postgresql.png")
    expect(screen.getByText(/own container, volume, credentials/i)).toBeInTheDocument()
    expect(screen.getByText("Private by default")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /create database/i })).toBeEnabled()
    await user.click(screen.getByRole("button", { name: /^custom/i }))
    expect(screen.getByRole("slider", { name: "CPU allocation" })).toHaveAttribute("aria-valuenow", "2")
    expect(screen.getByRole("slider", { name: "CPU allocation" })).toHaveAttribute("aria-valuemax", "3.6")
    expect(screen.getByRole("slider", { name: "Memory allocation" })).toHaveAttribute("aria-valuenow", "2")
    expect(screen.getByRole("slider", { name: "Memory allocation" })).toHaveAttribute("aria-valuemax", "3")
    expect(screen.getByText(/3.6 allocatable vCPU remains/i)).toBeInTheDocument()
    expect(github).not.toHaveBeenCalled()
  })

  it("blocks a known duplicate database service name with actionable guidance", async () => {
    const existingDatabase: ServiceDTO = { ...service, id: "database-1", service_type: "database", name: "database", repo_url: "", runtime: "database" }
    vi.spyOn(api, "application").mockResolvedValue({ application, environments: [environment], services: [existingDatabase], service_bindings: {} })
    mockDatabaseCatalog()

    renderScreen()

    expect(await screen.findByText("A service with this name already exists in this project. Choose a different name.")).toBeInTheDocument()
    expect(screen.getByLabelText("Service name")).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByRole("button", { name: /^create database$/i })).toBeDisabled()
  })

  it("explains a duplicate name returned by the database API", async () => {
    const user = userEvent.setup()
    mockApplication()
    mockDatabaseCatalog()
    vi.spyOn(api, "createDatabaseService").mockRejectedValue(new APIError(409, "database_service_name_conflict"))

    renderScreen()
    await user.click(await screen.findByRole("button", { name: /^create database$/i }))

    expect(await screen.findByText("A service named “database” already exists in this project. Choose a different service name.")).toBeInTheDocument()
  })
})
