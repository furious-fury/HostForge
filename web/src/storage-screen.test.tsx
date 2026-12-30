import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { api, APIError, type ServiceDTO, type StorageFolderDTO } from "@/api"
import { StorageScreen } from "@/storage-screen"
import { ToastProvider } from "@/toast-provider"

const at = "2026-12-29T10:00:00Z"
const times = { created_at: at, updated_at: at }
const uploads: StorageFolderDTO = {
  id: "a", path: "/uploads", created_at: at, service_id: "web", service_name: "web", application_id: "shop", application_name: "Shop", environment_id: "production",
  volumes: [{ environment_id: "production", environment_name: "Production", size_bytes: 42 * 1024 ** 2 }, { environment_id: "staging", environment_name: "Staging", size_bytes: 0 }],
}
const data: StorageFolderDTO = { ...uploads, id: "b", path: "/data", service_id: "notes", service_name: "notes", application_id: "blog", application_name: "Blog", volumes: [] }

function open(folders?: StorageFolderDTO[]) {
  const load = vi.spyOn(api, "storage")
  if (folders) load.mockResolvedValue({ folders })
  else load.mockRejectedValue(new Error("down"))
  render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><StorageScreen /></ToastProvider></QueryClientProvider></MemoryRouter>)
  return userEvent.setup()
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  Element.prototype.scrollIntoView = vi.fn()
  const application = { id: "shop", name: "Shop", description: "", archived: false, ...times }
  const service = (id: string, service_type: string) => ({ id, name: id, service_type, application_id: "shop", ...times }) as ServiceDTO
  vi.spyOn(api, "applications").mockResolvedValue({ applications: [application] })
  vi.spyOn(api, "application").mockResolvedValue({ application, environments: [], services: [service("web", "application"), service("api", "application"), service("orders-db", "database")], service_bindings: {}, database_instances: {} })
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it("shows the folders of every app with their size, and finds one", async () => {
  const user = open([data, uploads])
  const rows = within(await screen.findByRole("table", { name: "Folders" })).getAllByRole("row").slice(1)
  expect(rows[0]).toHaveTextContent(/\/data.*notes.*Blog.*From the next deploy/)
  expect(rows[1]).toHaveTextContent(/\/uploads.*web.*Shop.*Production: 42 MB.*Staging: 0 B/)
  expect(within(rows[1]).getByRole("link", { name: "web" })).toHaveAttribute("href", "/projects/shop/production/web/settings")
  expect(screen.getByText("42 MB in 2 folders")).toBeInTheDocument()

  await user.type(screen.getByLabelText("Search folders"), "blog")
  expect(screen.getByText("1 of 2")).toBeInTheDocument()
  await user.clear(screen.getByLabelText("Search folders"))
  await user.type(screen.getByLabelText("Search folders"), "nothing")
  await user.click(screen.getByRole("button", { name: "Show all folders" }))
  expect(screen.getByRole("link", { name: "web" })).toBeInTheDocument()
})

it("adds a folder to an app that you choose", async () => {
  const add = vi.spyOn(api, "addServiceStorage").mockRejectedValueOnce(new APIError(409, "duplicate_storage_path")).mockResolvedValue({ folder: { id: "c", path: "/data" } })
  const user = open([])
  await user.click(await screen.findByRole("button", { name: "Add folder" }))
  const field = await screen.findByLabelText("Folder to keep")
  await user.type(field, "/data")
  // Without an app there is nowhere to put it.
  expect(screen.getByRole("button", { name: "Add folder" })).toBeDisabled()
  await user.click(screen.getByRole("combobox", { name: "App" }))
  expect(screen.queryByRole("option", { name: /orders-db/ })).not.toBeInTheDocument()
  await user.click(screen.getByRole("option", { name: "api, Shop" }))
  await user.click(screen.getByRole("button", { name: "Add folder" }))
  expect(field).toHaveAccessibleDescription("This app already keeps this folder.")
  await user.click(screen.getByRole("button", { name: "Add folder" }))
  expect(add).toHaveBeenLastCalledWith("api", "/data")
  expect(await screen.findByText("/data added. Deploy api to use it.")).toBeInTheDocument()
  expect(screen.queryByLabelText("Folder to keep")).not.toBeInTheDocument()
})

it("removes a folder after you type its name", async () => {
  const remove = vi.spyOn(api, "deleteServiceStorage").mockResolvedValue({ status: "deleted" })
  const user = open([uploads])
  await user.click(await screen.findByRole("button", { name: "Remove /uploads from web" }))
  const dialog = await screen.findByRole("alertdialog")
  expect(dialog).toHaveTextContent("deletes its files in Production and Staging")
  await user.type(within(dialog).getByRole("textbox"), "/uploads")
  await user.click(within(dialog).getByRole("button", { name: "Remove folder" }))
  expect(remove).toHaveBeenCalledWith("web", "a")
})

it("says when the folders do not load", async () => {
  open()
  expect(await screen.findByRole("button", { name: /retry|try again/i })).toBeInTheDocument()
})
