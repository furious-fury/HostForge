import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { expect, it, vi } from "vitest"

import { ConfirmationAction } from "@/components/confirmation-action"
import { History } from "@/components/blocks"
import { DataTable } from "@/components/data-table"
import { Field } from "@/components/field"
import { FolderIcon } from "@/components/icons"
import { LogView } from "@/components/log-view"
import { SideMenu } from "@/components/side-menu"
import { Steps } from "@/components/steps"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

it("blocks clicks on a busy button", async () => {
  const onClick = vi.fn()
  render(<Button busy onClick={onClick}>Deploy</Button>)

  const button = screen.getByRole("button", { name: "Deploy" })
  expect(button).toHaveAttribute("aria-busy", "true")
  await userEvent.click(button)
  expect(onClick).not.toHaveBeenCalled()
})

it("ties the label and the error to the input", () => {
  render(<Field label="App name" hint="Used in the address." error="Use letters only.">{(control) => <Input {...control} />}</Field>)

  const input = screen.getByRole("textbox", { name: "App name" })
  expect(input).toBeInvalid()
  expect(input).toHaveAccessibleDescription("Use letters only.")
})

it("says the state of each step in words", () => {
  render(<Steps steps={[{ label: "Get code", state: "done" }, { label: "Build", state: "failed" }, { label: "Start", state: "waiting" }]} />)

  expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Get code, done", "Build failed", "Start, waiting"])
})

it("keeps the table roles that the phone layout would remove", () => {
  render(<DataTable label="Services" rows={[{ name: "web", state: "Running" }]} rowKey={(row) => row.name} columns={[{ label: "Service", render: (row) => row.name }, { label: "Now", render: (row) => row.state }]} />)

  const table = screen.getByRole("table", { name: "Services" })
  expect(within(table).getByRole("rowheader", { name: "web" })).toBeInTheDocument()
  expect(within(table).getByRole("cell", { name: "Running" })).toBeInTheDocument()
})

it("draws the background of a chart also where there is no data", () => {
  render(<History description="CPU" points={[{ label: "10:00" }, { label: "10:01", value: 40 }]} max={100} axis={["10:00", "10:01"]} />)

  expect(screen.getByTitle("10:00: no data")).toHaveClass("blocks-column")
  expect(screen.getByTitle("10:01: 40")).toHaveClass("blocks-column")
})

it("searches a log and says when nothing matches", async () => {
  const user = userEvent.setup()
  const lines = [{ id: 1, text: "npm run build" }, { id: 2, text: "Error: no database", error: true }]
  render(<LogView label="build log" fileName="build.log" empty="No output yet." lines={lines} />)
  const log = screen.getByRole("log", { name: "build log" })

  await user.type(screen.getByRole("searchbox"), "error")
  expect(log).toHaveTextContent("Error: no database")
  expect(log).not.toHaveTextContent("npm run build")

  await user.type(screen.getByRole("searchbox"), " 42")
  expect(log).toHaveTextContent('No line contains "error 42".')
})

it("wraps long log lines until you turn that off", async () => {
  const user = userEvent.setup()
  render(<LogView label="build log" fileName="build.log" empty="No output yet." lines={[{ id: 1, text: "a long line" }]} />)
  const wrap = screen.getByRole("button", { name: "Wrap" })

  expect(wrap).toHaveAttribute("aria-pressed", "true")
  expect(screen.getByText("a long line")).toHaveClass("whitespace-pre-wrap")
  await user.click(wrap)
  expect(screen.getByText("a long line")).toHaveClass("whitespace-pre")
})

function renderDelete() {
  const onConfirm = vi.fn()
  render(<ConfirmationAction destructive trigger={<button>Open</button>} title="Delete orders?" description="The data is lost." confirmLabel="Delete" confirmationText="orders" onConfirm={onConfirm} />)
  return onConfirm
}

it("asks for the name before it deletes on desktop", async () => {
  const user = userEvent.setup()
  const onConfirm = renderDelete()
  await user.click(screen.getByRole("button", { name: "Open" }))

  expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled()
  await user.type(screen.getByRole("textbox"), "orders")
  await user.click(screen.getByRole("button", { name: "Delete" }))
  expect(onConfirm).toHaveBeenCalledOnce()
})

it("asks for a second tap before it deletes on a phone", async () => {
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: query === "(max-width: 767px)" }) as MediaQueryList)
  const user = userEvent.setup()
  const onConfirm = renderDelete()
  await user.click(screen.getByRole("button", { name: "Open" }))
  await user.click(screen.getByRole("button", { name: "Delete" }))

  expect(onConfirm).not.toHaveBeenCalled()
  await user.click(screen.getByRole("button", { name: "Yes, I am sure" }))
  expect(onConfirm).toHaveBeenCalledOnce()
})

it("draws menu icons in duotone, and solid only for the open page", () => {
  render(<MemoryRouter><SideMenu active="/b" groups={[{ label: "Group", items: [{ label: "A", href: "/a", icon: FolderIcon }, { label: "B", href: "/b", icon: FolderIcon }] }]} /></MemoryRouter>)
  expect(screen.getByRole("link", { name: "A" }).querySelector("[opacity]")).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "B" }).querySelector("[opacity]")).not.toBeInTheDocument()
})
