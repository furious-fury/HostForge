import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, describe, expect, it, vi } from "vitest"

import { AddDatabaseScreen } from "@/add-database"
import { AddServiceScreen } from "@/add-service-screen"
import { api, APIError, type BackupDestinationDTO, type DatabaseEngineDTO, type ServiceDTO } from "@/api"
import { ToastProvider } from "@/toast-provider"

const GB = 1024 ** 3
const times = { created_at: "2026-07-01T00:00:00Z", updated_at: "2026-07-01T00:00:00Z" }
const application = { id: "shop", name: "Shop", description: "", archived: false, ...times }
const project = (id: string, name: string, archived = false) => ({ ...application, id, name, archived })
const environments = (["Production", "Staging"] as const).map((name) => ({ id: name.toLowerCase(), application_id: "shop", name, slug: name.toLowerCase(), kind: name.toLowerCase() as "production" | "staging", ...times }))
const engine = (id: DatabaseEngineDTO["id"], name: string, versions: string[], minimum = GB / 2): DatabaseEngineDTO => ({ id, name, description: `About ${name}.`, category: "Relational", versions: versions.map((version, index) => ({ version, default: index === 0, provisioning_available: true })), internal_port: 5432, connection_variable: "DATABASE_URL", minimum_memory_bytes: minimum })
const presets = [
  { id: "development" as const, name: "Development", description: "Low traffic.", cpu_limit_millis: 500, memory_limit_bytes: GB / 2 },
  { id: "standard" as const, name: "Standard", description: "Small production.", cpu_limit_millis: 1000, memory_limit_bytes: GB },
  { id: "custom" as const, name: "Custom", description: "", cpu_limit_millis: 0, memory_limit_bytes: 0 },
]
const capacity = (cpu: number, memory: number) => ({ available: true, cpu_total_millis: 4000, cpu_allocated_millis: 0, cpu_reserve_millis: 400, cpu_available_millis: cpu, memory_total_bytes: 4 * GB, memory_allocated_bytes: 0, memory_reserve_bytes: GB, memory_available_bytes: memory })
const place = (id: string, name: string) => ({ id, name }) as BackupDestinationDTO

type Setup = { services?: string[]; places?: BackupDestinationDTO[]; room?: [number, number] }

function mockServer({ services = [], places = [], room = [3600, 3 * GB] }: Setup = {}) {
  vi.spyOn(api, "application").mockResolvedValue({ application, environments, services: services.map((name) => ({ id: name, name, service_type: "database", ...times }) as ServiceDTO), service_bindings: {} })
  vi.spyOn(api, "applications").mockResolvedValue({ applications: [application] })
  vi.spyOn(api, "databaseEngines").mockResolvedValue({ engines: [engine("postgresql", "PostgreSQL", ["18", "17"]), engine("mysql", "MySQL", ["8.4"], GB)], resource_presets: presets, resource_capacity: capacity(...room) })
  vi.spyOn(api, "backupDestinations").mockResolvedValue({ destinations: places })
  return vi.spyOn(api, "createDatabaseService").mockResolvedValue({ service: { id: "new" } } as Awaited<ReturnType<typeof api.createDatabaseService>>)
}

function Address() {
  return <output data-testid="address">{useLocation().pathname}</output>
}

function open(environment = "production") {
  return show(`/projects/shop/services/new?environment=${environment}&type=database`, <AddServiceScreen projectID="shop" />)
}

function show(address: string, screen: ReactNode) {
  render(
    <MemoryRouter initialEntries={[address]}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider>{screen}<Address /></ToastProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  )
  return userEvent.setup()
}

const submit = () => screen.getByRole("button", { name: "Create database" })

afterEach(() => vi.restoreAllMocks())

describe("add a database", () => {
  it("needs one click, and opens the page with the URL to copy", async () => {
    const create = mockServer()
    const user = open("staging")
    expect(await screen.findByLabelText("Name")).toHaveValue("postgresql")
    expect(screen.getByRole("combobox", { name: "Project" })).toHaveTextContent("Shop")
    expect(screen.getByRole("switch", { name: "Staging" })).toBeChecked()
    expect(screen.getByRole("switch", { name: "Production" })).not.toBeChecked()
    expect(await screen.findByText(/You have no bucket for backups/)).toBeInTheDocument()
    // The URL works in every app, so there is nothing to connect here.
    expect(screen.queryByText(/connect an app|DATABASE_URL/i)).not.toBeInTheDocument()
    await waitFor(() => expect(submit()).toBeEnabled())
    await user.click(submit())
    await waitFor(() => expect(create).toHaveBeenCalledWith("shop", { name: "postgresql", engine: "postgresql", version: "18", environment_ids: ["staging"], resource_preset: "development" }))
    await waitFor(() => expect(screen.getByTestId("address")).toHaveTextContent("/projects/shop/staging/new"))
  })

  it("takes a size that the engine can run with, and adds up the environments", async () => {
    const create = mockServer()
    const user = open()
    await user.click(await screen.findByRole("radio", { name: /MySQL/ }))
    expect(screen.getByRole("radio", { name: /Development.*MySQL needs 1.0 GB/ })).toBeDisabled()
    expect(screen.getByRole("radio", { name: /Standard/ })).toBeChecked()
    await user.click(screen.getByRole("switch", { name: "Staging" }))
    expect(screen.getByText("2, in Production and Staging")).toBeInTheDocument()
    expect(screen.getByText("2 CPU cores")).toBeInTheDocument()
    expect(screen.getByText("2.0 GB")).toBeInTheDocument()
    await waitFor(() => expect(submit()).toBeEnabled())
    await user.click(submit())
    await waitFor(() => expect(create).toHaveBeenCalledWith("shop", expect.objectContaining({ name: "mysql", engine: "mysql", version: "8.4", environment_ids: ["production", "staging"], resource_preset: "standard" })))
  })

  it("takes a custom size within what the server has left", async () => {
    const create = mockServer()
    const user = open()
    await user.click(await screen.findByRole("radio", { name: /Custom/ }))
    const memory = screen.getByRole("slider", { name: "Memory" })
    expect(memory).toHaveAttribute("aria-valuetext", "2.0 GB")
    memory.focus()
    // 3 GB is all that is left, so more key presses do nothing.
    await user.keyboard("{ArrowRight}{ArrowRight}{ArrowRight}")
    expect(memory).toHaveAttribute("aria-valuetext", "3.0 GB")
    // Two environments share what is left.
    await user.click(screen.getByRole("switch", { name: "Staging" }))
    expect(memory).toHaveAttribute("aria-valuetext", "1.5 GB")
    screen.getByRole("slider", { name: "CPU" }).focus()
    await user.keyboard("{ArrowRight}")
    await waitFor(() => expect(submit()).toBeEnabled())
    await user.click(submit())
    await waitFor(() => expect(create).toHaveBeenCalledWith("shop", expect.objectContaining({ resource_preset: "custom", custom_cpu_millis: 1500, custom_memory_bytes: 1.5 * GB })))
  })

  it("says so when the server is full", async () => {
    mockServer({ room: [200, GB / 4] })
    open()
    expect(await screen.findByText(/too little CPU or memory left for PostgreSQL/)).toBeInTheDocument()
    expect(submit()).toBeDisabled()
  })

  it("backs up every day when there is storage, unless you turn it off", async () => {
    const create = mockServer({ places: [place("r2", "R2"), place("s3", "S3")] })
    const user = open()
    expect(await screen.findByRole("switch", { name: "Back up every day" })).toBeChecked()
    await user.click(screen.getByRole("combobox", { name: "Goes to" }))
    await user.click(await screen.findByRole("option", { name: "S3" }))
    await user.click(submit())
    await waitFor(() => expect(create).toHaveBeenCalledWith("shop", expect.objectContaining({ backup_enabled: true, backup_destination_id: "s3" })))
  })

  it("starts with a free name, and explains a name that is taken", async () => {
    const create = mockServer({ services: ["postgresql", "orders"] })
    create.mockRejectedValue(new APIError(409, "database_service_name_conflict"))
    const user = open()
    const name = await screen.findByLabelText("Name")
    expect(name).toHaveValue("postgresql-2")
    await user.clear(name)
    await user.type(name, "Orders")
    expect(name).toHaveAccessibleDescription("This project already has a service with this name.")
    expect(submit()).toBeDisabled()
    await user.type(name, "-db")
    await user.click(submit())
    expect(await screen.findByText("The database was not created")).toBeInTheDocument()
    expect(screen.getByText(/Choose another name/)).toBeInTheDocument()
  })
})

describe("the project of a new database", () => {
  const openAlone = () => show("/databases/new", <AddDatabaseScreen />)
  const picker = () => screen.findByRole("combobox", { name: "Project" })
  const pick = async (user: ReturnType<typeof openAlone>, name: string) => {
    await user.click(await picker())
    await user.click(await screen.findByRole("option", { name }))
  }

  it("shows the only project", async () => {
    mockServer()
    openAlone()
    expect(await picker()).toHaveTextContent("Shop")
    await waitFor(() => expect(submit()).toBeEnabled())
  })

  it("never picks one of many", async () => {
    const create = mockServer()
    vi.mocked(api.applications).mockResolvedValue({ applications: [application, project("blog", "Blog"), project("old", "Old", true)] })
    const user = openAlone()
    expect(await picker()).toHaveTextContent("Pick a project")
    await screen.findByText(/You have no bucket for backups/)
    expect(submit()).toBeDisabled()
    await user.click(await picker())
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Shop", "Blog", "New project"])
    // The plus tells it apart from a project with that name.
    expect(screen.getByRole("option", { name: "New project" }).querySelector("svg")).toBeInTheDocument()
    expect(screen.getByRole("option", { name: "Blog" }).querySelector("svg")).not.toBeInTheDocument()
    await user.click(screen.getByRole("option", { name: "Blog" }))
    await waitFor(() => expect(submit()).toBeEnabled())
    await user.click(submit())
    await waitFor(() => expect(create).toHaveBeenCalledWith("blog", expect.objectContaining({ environment_ids: ["production"] })))
  })

  it("makes a new project once, also when the database fails at first", async () => {
    const create = mockServer()
    const makeProject = vi.spyOn(api, "createApplication").mockImplementation(async () => {
      vi.mocked(api.applications).mockResolvedValue({ applications: [application, project("shared", "Shared")] })
      return { application: project("shared", "Shared") }
    })
    create.mockRejectedValueOnce(new APIError(409, "database_resource_capacity_exceeded"))
    const user = openAlone()
    await pick(user, "New project")
    expect(submit()).toBeDisabled()
    const name = screen.getByLabelText("Name of the project")
    await user.type(name, "shop")
    expect(name).toHaveAccessibleDescription("You already have a project with this name.")
    expect(submit()).toBeDisabled()
    await user.clear(name)
    await user.type(name, "Shared")
    await user.click(screen.getByRole("switch", { name: "Staging" }))
    await waitFor(() => expect(submit()).toBeEnabled())
    await user.click(submit())

    expect(await screen.findByText(/Your new project Shared is there/)).toBeInTheDocument()
    expect(await picker()).toHaveTextContent("Shared")
    await user.click(submit())
    await waitFor(() => expect(screen.getByTestId("address")).toHaveTextContent("/projects/shared/production/new"))
    expect(create).toHaveBeenLastCalledWith("shared", expect.objectContaining({ environment_ids: ["production", "staging"] }))
    expect(makeProject).toHaveBeenCalledTimes(1)
  })

  it("starts with a new project when there is none", async () => {
    mockServer()
    vi.mocked(api.applications).mockResolvedValue({ applications: [] })
    openAlone()
    expect(await picker()).toHaveTextContent("New project")
    expect(screen.getByLabelText("Name of the project")).toBeInTheDocument()
  })
})
