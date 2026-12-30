import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"

import { ToastProvider, useToast } from "@/toast-provider"

function Trigger() {
  const toast = useToast()
  return <button onClick={() => { toast("Saved"); toast("Restarted") }}>Show</button>
}

afterEach(() => vi.unstubAllGlobals())

it("shows and dismisses messages over plain HTTP, where crypto.randomUUID does not exist", async () => {
  vi.stubGlobal("crypto", {})
  const user = userEvent.setup()
  render(<ToastProvider><Trigger /></ToastProvider>)

  await user.click(screen.getByRole("button", { name: "Show" }))
  expect(screen.getByText("Saved")).toBeInTheDocument()
  expect(screen.getByText("Restarted")).toBeInTheDocument()

  await user.click(screen.getAllByRole("button", { name: "Dismiss notification" })[0])
  expect(screen.queryByText("Saved")).not.toBeInTheDocument()
  expect(screen.getByText("Restarted")).toBeInTheDocument()
})
