import type { ReactNode } from "react"

import type { NotificationChannelDTO, NotificationServiceKind, NotificationSettingsDTO } from "@/api"
import { Field } from "@/components/field"
import { PasswordInput } from "@/components/password-input"
import { Input } from "@/components/ui/input"
import { textLink } from "@/lib/links"

// The services that can get messages. Each one needs something else, so each
// one has its own form.
export const serviceNames: Record<NotificationServiceKind, string> = { slack: "Slack", discord: "Discord", telegram: "Telegram", email: "Email" }
export const serviceKinds = Object.keys(serviceNames) as NotificationServiceKind[]

/** The logo in its own colors. Some need a light tile in dark mode. */
export function ServiceLogo({ kind }: { kind: NotificationServiceKind }) {
  return (
    <span className="grid size-11 shrink-0 place-items-center rounded-lg border bg-card dark:bg-foreground">
      <img src={`/notify/${kind}.svg`} alt="" className="size-7" />
    </span>
  )
}

/** Where the messages go. A webhook says nothing about its channel. */
export function serviceTarget({ kind, settings }: NotificationChannelDTO) {
  if (kind === "email") return settings.to
  return kind === "telegram" ? `Chat ${settings.chat_id ?? ""}` : `A ${serviceNames[kind]} channel`
}

type Text = Record<"webhook" | "bot_token" | "chat_id" | "host" | "port" | "username" | "password" | "from" | "to", string>

/** What the fields show at first. A secret is always empty. */
export function newText(settings: NotificationSettingsDTO = {}): Text {
  return {
    webhook: "", bot_token: "", chat_id: settings.chat_id ?? "",
    host: settings.host ?? "", port: String(settings.port ?? 587), username: settings.username ?? "", password: "", from: settings.from ?? "", to: settings.to ?? "",
  }
}

const webhooks = { slack: /^https:\/\/hooks\.slack\.com\/services\/./, discord: /^https:\/\/((canary|ptb)\.)?discord(app)?\.com\/api\/webhooks\/./ }

/**
 * The settings to send, or nothing when a field is still missing. The server checks them again.
 * An empty secret keeps the saved one, but a saved password goes only to its own mail server.
 */
export function readSettings(kind: NotificationServiceKind, text: Text, saved?: NotificationSettingsDTO): NotificationSettingsDTO | undefined {
  const { webhook, bot_token, chat_id, host, username, from, to } = Object.fromEntries(Object.entries(text).map(([key, value]) => [key, value.trim()])) as Text
  const { password } = text
  if (kind === "slack" || kind === "discord") return webhooks[kind].test(webhook) || (saved && !webhook) ? { webhook } : undefined
  if (kind === "telegram") return chat_id && (bot_token || saved) ? { bot_token, chat_id } : undefined
  const port = Number(text.port)
  if (!host || !from || !to || !Number.isInteger(port) || port < 1 || port > 65_535 || (username ? !password && !(saved?.username && saved.host === host) : password)) return undefined
  return { host, port, username, password, from, to }
}

type ServiceFieldsProps = { kind: NotificationServiceKind; text: Text; onChange: (text: Text) => void; saved?: NotificationSettingsDTO; children?: ReactNode }

/** The fields of one service in two columns. The children come last, in the same columns. */
export function ServiceFields({ kind, text, onChange, saved, children }: ServiceFieldsProps) {
  const keeps = "Leave it empty to keep the saved one."
  const field = (key: keyof Text, label: string, { hint, error, placeholder, numeric }: { hint?: ReactNode; error?: string; placeholder?: string; numeric?: boolean } = {}) => (
    <Field label={label} hint={hint} error={error}>
      {(control) => <Input {...control} value={text[key]} onChange={(event) => onChange({ ...text, [key]: event.target.value })} placeholder={placeholder} inputMode={numeric ? "numeric" : undefined} autoCapitalize="none" autoComplete="off" spellCheck={false} className="font-mono" />}
    </Field>
  )
  const secret = (key: keyof Text, label: string, hint: ReactNode) => (
    <Field label={label} hint={hint}>
      {(control) => <PasswordInput {...control} what={label.toLowerCase()} value={text[key]} onChange={(event) => onChange({ ...text, [key]: event.target.value })} />}
    </Field>
  )
  const columns = (fields: ReactNode) => <div className="grid items-start gap-4 md:grid-cols-2">{fields}{children}</div>
  const link = (href: string, label: string) => <a href={href} target="_blank" rel="noreferrer" className={textLink}>{label}</a>

  if (kind === "slack" || kind === "discord") {
    const wrong = text.webhook.trim() && !webhooks[kind].test(text.webhook.trim())
    return columns(field("webhook", "Webhook address", {
      placeholder: kind === "slack" ? "https://hooks.slack.com/services/..." : "https://discord.com/api/webhooks/...",
      error: wrong ? `This is not a webhook address of ${serviceNames[kind]}.` : undefined,
      hint: saved ? keeps : kind === "slack"
        ? <>Make one for your channel: {link("https://api.slack.com/messaging/webhooks", "Slack's guide")}.</>
        : <>In Discord: settings of the channel, Integrations, Webhooks. {link("https://support.discord.com/hc/en-us/articles/228383668", "Discord's guide")}</>,
    }))
  }
  if (kind === "telegram") {
    return columns(
      <>
        {secret("bot_token", "Bot token", saved ? keeps : <>Write to {link("https://t.me/BotFather", "@BotFather")} to make a bot. It gives you the token.</>)}
        {field("chat_id", "Chat ID", { placeholder: "123456789", hint: <>Write to your new bot first, or add it to your group. {link("https://t.me/userinfobot", "@userinfobot")} tells you your own ID.</> })}
      </>,
    )
  }
  return columns(
    <>
      <div className="grid grid-cols-[1fr_5.5rem] items-start gap-4">
        {field("host", "Mail server", { placeholder: "smtp.example.com" })}
        {field("port", "Port", { numeric: true })}
      </div>
      {field("to", "Send to", { placeholder: "you@example.com", hint: "For more than one, put a comma between them." })}
      {field("username", "Username", { hint: "Leave it empty if the server needs none." })}
      {secret("password", "Password", saved?.username && saved.host === text.host.trim() ? keeps : "Gmail needs an app password.")}
      {field("from", "From", { placeholder: "hostforge@example.com", hint: "An address that this mail server may use." })}
    </>,
  )
}
