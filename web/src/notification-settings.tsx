import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useId, useState } from "react"

import { api, type NotificationChannelDTO, type NotificationKind, type NotificationServiceKind, queryKeys } from "@/api"
import { ConfirmationAction } from "@/components/confirmation-action"
import { Field } from "@/components/field"
import { PlusIcon, TrashIcon } from "@/components/icons"
import { OptionCards } from "@/components/option-cards"
import { LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { When } from "@/components/when"
import { errorText } from "@/lib/format"
import { textLink } from "@/lib/links"
import { newText, readSettings, ServiceFields, serviceKinds, ServiceLogo, serviceNames, serviceTarget } from "@/notification-services"
import { SaveRow } from "@/save-row"
import { useToast } from "@/toast-provider"

const kinds: { value: NotificationKind; label: string; detail: string }[] = [
  { value: "deploy_failed", label: "A deploy failed", detail: "With the reason and the commit." },
  { value: "app_crashed", label: "An app stopped working", detail: "After two minutes, and again when it runs." },
  { value: "backup_failed", label: "A backup failed", detail: "The first time, and again when backups work." },
  { value: "job_failed", label: "A scheduled job failed", detail: "The first time, and again when it works." },
  { value: "disk_low", label: "The disk is almost full", detail: "Before it blocks your deploys." },
  { value: "deploy_worked", label: "A deploy worked", detail: "One message for every deploy." },
]
const usual: NotificationKind[] = ["deploy_failed", "app_crashed", "backup_failed", "job_failed", "disk_low"]

const knownErrors: Record<string, string> = {
  invalid_webhook_address: "This is not a webhook address of this service.",
  invalid_bot_token: "This is not a bot token. It looks like 123456:ABC-DEF.",
  invalid_chat_id: "This is not a chat ID. It is a number, or the @name of a public channel.",
  invalid_mail_settings: "Check the mail server, the port and the email addresses.",
  channel_already_added: "This channel is here already.",
  webhook_gone: "The webhook does not exist any more. Make a new one.",
  telegram_token_wrong: "Telegram does not know this bot token.",
  telegram_chat_wrong: "The bot cannot write in this chat. Check the chat ID, and write to the bot first or add it to the group.",
  mail_sign_in_failed: "The mail server refused the username or the password.",
  mail_server_insecure: "The mail server has no safe connection, so HostForge did not send your password. Check the name of the server and the port.",
  message_refused: "The service did not accept the message.",
  service_unreachable: "The service did not answer. Try again in a minute.",
  channel_unreadable: "The encryption key of this server changed. Remove this channel and add it again.",
  env_encryption_key_missing: "This server has no encryption key, so it cannot keep these settings safe. Set HOSTFORGE_ENV_ENCRYPTION_KEY and restart HostForge.",
}
const problemText = (error: Error) => knownErrors[error.message] ?? errorText(error)

export function Notifications() {
  const query = useQuery({ queryKey: queryKeys.notificationChannels, queryFn: ({ signal }) => api.notificationChannels(signal) })
  const [adding, setAdding] = useState(false)
  const channels = query.data?.channels

  if (!channels) return <Tray title="Channels">{query.isError ? <LoadError what="the channels" onRetry={() => void query.refetch()} /> : <LoadingRows label="Loading the channels" />}</Tray>
  return (
    <>
      {channels.map((channel) => <Channel key={channel.id} saved={channel} />)}
      {adding || !channels.length
        ? <NewChannel onDone={() => setAdding(false)} onCancel={channels.length ? () => setAdding(false) : undefined} />
        : <Button variant="outline" className="self-start" onClick={() => setAdding(true)}><PlusIcon />Add another channel</Button>}
    </>
  )
}

function NewChannel({ onDone, onCancel }: { onDone: () => void; onCancel?: () => void }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [kind, setKind] = useState<NotificationServiceKind>("slack")
  const [text, setText] = useState(() => newText())
  const [typedName, setName] = useState<string>()
  const [messages, setMessages] = useState(usual)
  const settings = readSettings(kind, text)
  const name = typedName ?? serviceNames[kind]
  const add = useMutation({
    mutationFn: () => api.addNotificationChannel({ kind, name: name.trim(), messages, settings: settings! }),
    onSuccess: async () => {
      toast(`${name.trim()} is added. A first message is there now.`)
      await queryClient.invalidateQueries({ queryKey: queryKeys.notificationChannels })
      onDone()
    },
  })
  const ready = settings && name.trim()
  const submit = (event: FormEvent) => { event.preventDefault(); if (ready && !add.isPending) add.mutate() }

  return (
    <Tray title={onCancel ? "Add another channel" : "Get a message when something fails"}>
      <form onSubmit={submit}>
        <div className="flex flex-col gap-4 p-3.5">
          <OptionCards
            label="Service"
            className="grid-cols-2 lg:grid-cols-4"
            options={serviceKinds.map((value) => ({ value, label: serviceNames[value], mark: <ServiceLogo kind={value} /> }))}
            value={kind}
            onChange={(next) => { setKind(next); add.reset() }}
          />
          <ServiceFields kind={kind} text={text} onChange={(next) => { setText(next); add.reset() }}>
            <Field label="Name" hint="How you see it here.">
              {(control) => <Input {...control} value={name} onChange={(event) => setName(event.target.value)} maxLength={60} autoComplete="off" />}
            </Field>
          </ServiceFields>
        </div>
        <Messages value={messages} onChange={setMessages} />
        <div className="flex flex-wrap items-center gap-2 border-t p-3.5">
          <Button type="submit" busy={add.isPending} disabled={!ready}>Add and send a test</Button>
          {onCancel && <Button type="button" variant="quiet" disabled={add.isPending} onClick={onCancel}>Cancel</Button>}
          {add.error && <p role="alert" className="w-full text-body text-bad">Not added. {problemText(add.error)}</p>}
        </div>
      </form>
    </Tray>
  )
}

function Channel({ saved }: { saved: NotificationChannelDTO }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<{ name?: string; messages?: NotificationKind[]; text?: ReturnType<typeof newText> }>({})
  const { name, messages } = { ...saved, ...draft }
  const settings = draft.text && readSettings(saved.kind, draft.text, saved.settings)
  const newSettings = JSON.stringify(draft.text) !== JSON.stringify(draft.text && newText(saved.settings))
  const changed = newSettings || name !== saved.name || kinds.some(({ value }) => messages.includes(value) !== saved.messages.includes(value))
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.notificationChannels })
  const save = useMutation({
    mutationFn: () => api.updateNotificationChannel(saved.id, { name: name.trim(), messages, ...(newSettings && { settings }) }),
    onSuccess: async () => { toast(newSettings ? "Channel saved. A test is there now." : "Channel saved."); await refresh(); setDraft({}) },
  })
  const test = useMutation({
    mutationFn: () => api.testNotificationChannel(saved.id),
    onSuccess: () => toast(`A test is in ${saved.name} now.`),
    onError: (error) => toast(`The test did not arrive. ${problemText(error)}`, { tone: "error", duration: 8000 }),
    onSettled: refresh,
  })
  const remove = useMutation({
    mutationFn: () => api.deleteNotificationChannel(saved.id),
    onSuccess: () => { toast(`${saved.name} is removed.`); return refresh() },
    onError: (error) => toast(`Not removed. ${errorText(error)}`, { tone: "error" }),
  })
  const submit = (event: FormEvent) => { event.preventDefault(); save.mutate() }

  return (
    <Tray title={saved.name} aside={saved.last_error ? <Status tone="bad">Does not arrive</Status> : <Status tone="good">Works</Status>}>
      {saved.last_error && <p className="border-b p-3.5 text-body text-bad">The last message did not arrive. {problemText(new Error(saved.last_error))}</p>}
      <form onSubmit={submit}>
        <div className="grid items-start gap-4 p-3.5 md:grid-cols-2">
          <Field label="Name">
            {(control) => <Input {...control} value={name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} maxLength={60} autoComplete="off" />}
          </Field>
          <div className="flex min-w-0 flex-col gap-1.5">
            <p className="text-body font-semibold">Sends to</p>
            <div className="flex min-h-11 items-center gap-3">
              <ServiceLogo kind={saved.kind} />
              <div className="min-w-0 flex-1">
                <p className="text-body wrap-anywhere">{serviceTarget(saved)}</p>
                <p className="text-small text-muted-foreground">Last message arrived <When at={saved.last_sent_at} /></p>
              </div>
              {!draft.text && <button type="button" onClick={() => setDraft({ ...draft, text: newText(saved.settings) })} className={`${textLink} min-h-8 text-body`}>Change</button>}
            </div>
          </div>
          {draft.text && <div className="md:col-span-2"><ServiceFields kind={saved.kind} text={draft.text} saved={saved.settings} onChange={(text) => { setDraft({ ...draft, text }); save.reset() }} /></div>}
        </div>
        <Messages value={messages} onChange={(next) => setDraft({ ...draft, messages: next })} />
        <SaveRow busy={save.isPending} changed={changed || Boolean(draft.text)} valid={changed && Boolean(name.trim() && (!newSettings || settings))} error={save.error && problemText(save.error)} onReset={() => { save.reset(); setDraft({}) }}>
          <Button type="button" variant="outline" busy={test.isPending} onClick={() => test.mutate()}>Send a test</Button>
          <ConfirmationAction
            destructive
            title={`Remove ${saved.name}?`}
            description={`HostForge sends no more messages there, and forgets its settings.`}
            confirmLabel="Remove"
            onConfirm={() => remove.mutate()}
            trigger={<Button type="button" variant="destructive" busy={remove.isPending}>{!remove.isPending && <TrashIcon />}Remove</Button>}
          />
        </SaveRow>
      </form>
    </Tray>
  )
}

function Messages({ value, onChange }: { value: NotificationKind[]; onChange: (value: NotificationKind[]) => void }) {
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-3 p-3.5 pt-0">
      <p id={id} className="text-body font-semibold">Send a message when</p>
      <div className="grid gap-x-10 gap-y-4 md:grid-cols-2">
        {kinds.map((kind) => (
          <div key={kind.value} className="flex items-start gap-3">
            <Switch className="mt-0.5" id={`${id}-${kind.value}`} aria-describedby={`${id}-${kind.value}-detail`} checked={value.includes(kind.value)} onCheckedChange={(on) => onChange(on ? [...value, kind.value] : value.filter((other) => other !== kind.value))} />
            <div className="min-w-0">
              <label htmlFor={`${id}-${kind.value}`} className="cursor-pointer text-body">{kind.label}</label>
              <p id={`${id}-${kind.value}-detail`} className="text-small text-muted-foreground">{kind.detail}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
