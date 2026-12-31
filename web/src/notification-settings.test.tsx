import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { api, APIError, type NotificationChannelDTO } from "@/api"
import { Notifications } from "@/notification-settings"
import { ToastProvider } from "@/toast-provider"

const ops: NotificationChannelDTO = { id: "c1", kind: "slack", name: "ops", settings: {}, messages: ["deploy_failed"], last_sent_at: "2026-12-30T10:00:00Z", last_error: "" }
const address = "https://discord.com/" + "api/webhooks/123/not-a-real-one"

function show(...channels: NotificationChannelDTO[]) {
  vi.spyOn(api, "notificationChannels").mockResolvedValue({ channels })
  render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><Notifications /></ToastProvider></QueryClientProvider></MemoryRouter>)
  return userEvent.setup()
}

beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }))
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it("adds a channel with the usual messages, without a message for every deploy", async () => {
  const add = vi.spyOn(api, "addNotificationChannel").mockRejectedValueOnce(new APIError(502, "webhook_gone")).mockResolvedValue({ channel: ops })
  const user = show()
  await user.click(await screen.findByRole("radio", { name: "Discord" }))
  const button = await screen.findByRole("button", { name: "Add and send a test" })
  await user.type(screen.getByLabelText("Webhook address"), "https://example.com/hook")
  expect(screen.getByText("This is not a webhook address of Discord.")).toBeInTheDocument()
  expect(button).toBeDisabled()

  await user.clear(screen.getByLabelText("Webhook address"))
  await user.type(screen.getByLabelText("Webhook address"), address)
  expect(screen.getByLabelText("Name")).toHaveValue("Discord")
  await user.click(button)
  expect(await screen.findByRole("alert")).toHaveTextContent("Not added. The webhook does not exist any more.")

  await user.click(screen.getByRole("switch", { name: "The disk is almost full" }))
  await user.click(button)
  await waitFor(() => expect(add).toHaveBeenLastCalledWith({ kind: "discord", settings: { webhook: address }, name: "Discord", messages: ["deploy_failed", "app_crashed", "backup_failed", "job_failed"] }))
})

it("changes, tests and removes a channel", async () => {
  const update = vi.spyOn(api, "updateNotificationChannel").mockResolvedValue({ status: "ok" })
  const test = vi.spyOn(api, "testNotificationChannel").mockRejectedValue(new APIError(502, "service_unreachable"))
  const remove = vi.spyOn(api, "deleteNotificationChannel").mockResolvedValue({ status: "ok" })
  const user = show(ops)
  const channel = within(await screen.findByRole("region", { name: "ops" }))
  expect(channel.getByText("Works")).toBeInTheDocument()

  const save = channel.getByRole("button", { name: "Save" })
  await user.click(channel.getByRole("switch", { name: "A deploy worked" }))
  await user.click(channel.getByRole("switch", { name: "A deploy worked" }))
  expect(save).toBeDisabled()
  await user.click(channel.getByRole("switch", { name: "A deploy worked" }))
  await user.click(save)
  await waitFor(() => expect(update).toHaveBeenCalledWith("c1", { name: "ops", messages: ["deploy_failed", "deploy_worked"] }))

  await user.click(channel.getByRole("button", { name: "Send a test" }))
  expect(await screen.findByText(/The test did not arrive\. The service did not answer/)).toBeInTheDocument()
  expect(test).toHaveBeenCalledWith("c1")

  await user.click(channel.getByRole("button", { name: "Remove" }))
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }))
  await waitFor(() => expect(remove).toHaveBeenCalledWith("c1"))
})

it("says why messages do not arrive, and offers another channel", async () => {
  const user = show({ ...ops, last_error: "webhook_gone" })
  expect(await screen.findByText("Does not arrive")).toBeInTheDocument()
  expect(screen.getByText(/The last message did not arrive\. The webhook does not exist any more/)).toBeInTheDocument()
  expect(screen.queryByRole("radio")).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Add another channel" }))
  expect(screen.getAllByRole("radio")).toHaveLength(4)
})

it("asks each service for what it needs", async () => {
  const add = vi.spyOn(api, "addNotificationChannel").mockResolvedValue({ channel: ops })
  const user = show()
  await user.click(await screen.findByRole("radio", { name: "Telegram" }))
  expect(screen.queryByLabelText("Webhook address")).not.toBeInTheDocument()
  const button = screen.getByRole("button", { name: "Add and send a test" })
  await user.type(screen.getByLabelText("Bot token"), "123:abc")
  expect(button).toBeDisabled()
  await user.type(screen.getByLabelText("Chat ID"), "7")
  await user.click(button)
  await waitFor(() => expect(add).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "telegram", name: "Telegram", settings: { bot_token: "123:abc", chat_id: "7" } })))

  await user.click(screen.getByRole("radio", { name: "Email" }))
  await user.type(screen.getByLabelText("Mail server"), "smtp.example.com")
  await user.type(screen.getByLabelText("From"), "forge@example.com")
  await user.type(screen.getByLabelText("Send to"), "me@example.com")
  expect(button).toBeEnabled()
  await user.type(screen.getByLabelText("Username"), "me")
  expect(button).toBeDisabled()
  await user.type(screen.getByLabelText("Password"), "pw")
  await user.click(button)
  await waitFor(() => expect(add).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "email", settings: { host: "smtp.example.com", port: 587, username: "me", password: "pw", from: "forge@example.com", to: "me@example.com" } })))
})

it("changes where messages go, and keeps a password that you leave empty", async () => {
  const update = vi.spyOn(api, "updateNotificationChannel").mockResolvedValue({ status: "ok" })
  const mail = { host: "smtp.example.com", port: 465, username: "me", from: "forge@example.com", to: "me@example.com" }
  const user = show({ ...ops, kind: "email", settings: mail })
  expect(await screen.findByText("me@example.com")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Change" }))
  const save = screen.getByRole("button", { name: "Save" })
  expect(save).toBeDisabled()
  expect(screen.getByLabelText("Password")).toHaveAccessibleDescription("Leave it empty to keep the saved one.")
  // The saved password must not go to another server.
  await user.type(screen.getByLabelText("Mail server"), ".evil")
  expect(save).toBeDisabled()
  await user.clear(screen.getByLabelText("Mail server"))
  await user.type(screen.getByLabelText("Mail server"), "smtp.example.com")
  await user.clear(screen.getByLabelText("Send to"))
  expect(save).toBeDisabled()
  await user.type(screen.getByLabelText("Send to"), "you@example.com")
  await user.click(save)
  await waitFor(() => expect(update).toHaveBeenCalledWith("c1", { name: "ops", messages: ["deploy_failed"], settings: { ...mail, password: "", to: "you@example.com" } }))
})
