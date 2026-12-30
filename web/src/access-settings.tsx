import { useMutation, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useState } from "react"
import { Link } from "react-router-dom"

import { api, queryKeys, type SessionDTO } from "@/api"
import { DataTable } from "@/components/data-table"
import { Field } from "@/components/field"
import { PasswordInput } from "@/components/password-input"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { When } from "@/components/when"
import { AddressForGitHub, LinkGitHub, useAccess, useGitHubKnowsAddress } from "@/github-account"
import { deviceName } from "@/lib/device"
import { errorText } from "@/lib/format"
import { useToast } from "@/toast-provider"

const methods: Record<SessionDTO["method"], string> = { github: "GitHub", password: "Password", link: "Link from the server", secret: "Admin secret" }

/** Who signs in, and which browsers are signed in now. */
export function Access({ app }: { app?: { configured: boolean; slug?: string } }) {
  const access = useAccess()
  const known = useGitHubKnowsAddress()

  if (!access.data || !app) return <Tray title="Your GitHub account">{access.isError ? <LoadError what="your account" onRetry={() => void access.refetch()} /> : <LoadingRows label="Loading your account" />}</Tray>
  const { account, sessions, name, password_set_at: passwordSetAt } = access.data
  return (
    <>
      <div className="grid gap-4 xl:grid-cols-2">
        <YourName key={name} saved={name} />
        <YourPassword setAt={passwordSetAt} />
      </div>
      <Tray title="Your GitHub account">
        {!app.configured
          ? <EmptyState action={<Button asChild><Link to="/setup">Connect GitHub</Link></Button>}>Connect GitHub first. Then you can sign in with your GitHub account.</EmptyState>
          : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-3.5">
                <div className="min-w-0 flex-1 basis-72 text-body">
                  {account && <p className="font-semibold wrap-anywhere">{account.login}</p>}
                  <p className="max-w-prose text-muted-foreground">{account ? "This is the only GitHub account that can sign in here." : passwordSetAt ? "Sign in with one click. Your password keeps working." : "Sign in with GitHub instead of the admin secret. After that, the secret works only for scripts."}</p>
                </div>
                <LinkGitHub returnTo="/settings/access" label={!account ? "Use my GitHub account" : known === false ? "Try it" : "Change"} choose={Boolean(account) && known !== false} variant={account ? "outline" : "default"} />
              </div>
              {known === false && <AddressForGitHub slug={app.slug} />}
            </>
          )}
      </Tray>
      <Sessions sessions={sessions} />
    </>
  )
}

function YourName({ saved }: { saved: string }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [name, setName] = useState(saved)
  const save = useMutation({
    mutationFn: api.setOwnerName,
    onSuccess: () => { toast("Name saved."); return queryClient.invalidateQueries({ queryKey: queryKeys.access }) },
  })
  const submit = (event: FormEvent) => { event.preventDefault(); save.mutate(name.trim()) }
  return (
    <Tray title="Your name">
      <form onSubmit={submit} className="flex flex-col gap-4 p-3.5">
        <Field label="Name" hint="Shown on Overview, and on the sign-in page in browsers you used before." error={save.error ? `Could not save the name. ${errorText(save.error)}` : undefined}>
          {(control) => <Input {...control} value={name} onChange={(event) => { setName(event.target.value); save.reset() }} maxLength={60} autoComplete="off" />}
        </Field>
        <Button type="submit" className="self-start" busy={save.isPending} disabled={name.trim() === saved}>Save</Button>
      </form>
    </Tray>
  )
}

const shortestPassword = 12

function YourPassword({ setAt }: { setAt: string | null }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [password, setPassword] = useState("")
  const save = useMutation({
    mutationFn: api.setOwnerPassword,
    onSuccess: () => {
      setPassword("")
      toast("Password saved. Every other browser is signed out.")
      return queryClient.invalidateQueries({ queryKey: queryKeys.access })
    },
  })
  const submit = (event: FormEvent) => { event.preventDefault(); save.mutate(password.trim()) }
  return (
    <Tray title="Your password" aside={setAt ? <>Set <When at={setAt} /></> : "Not set"}>
      <form onSubmit={submit} className="flex flex-col gap-4 p-3.5">
        <Field label="New password" hint={`At least ${shortestPassword} characters. A new password signs out every other browser.`} error={save.error ? `Could not save the password. ${errorText(save.error)}` : undefined}>
          {(control) => <PasswordInput {...control} what="new password" value={password} onChange={(event) => { setPassword(event.target.value); save.reset() }} maxLength={200} />}
        </Field>
        <Button type="submit" className="self-start" busy={save.isPending} disabled={password.trim().length < shortestPassword}>Save</Button>
      </form>
    </Tray>
  )
}

function Sessions({ sessions }: { sessions: readonly SessionDTO[] }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const done = {
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.access }),
    onError: (error: Error) => toast(`Could not sign out the device. ${errorText(error)}`, { tone: "error" }),
  }
  const end = useMutation({ mutationFn: api.endSession, ...done })
  const endOthers = useMutation({ mutationFn: api.endOtherSessions, ...done })

  return (
    <Tray title="Where you are signed in">
      {sessions.length
        ? <DataTable label="Where you are signed in" rows={sessions} rowKey={({ id }) => id} columns={[
            { label: "Device", render: ({ user_agent }) => deviceName(user_agent) },
            { label: "Signed in with", render: ({ method }) => methods[method] },
            { label: "IP address", render: ({ ip }) => ip, mono: true },
            { label: "Last used", render: ({ current, last_seen_at }) => current ? <Status tone="good">This device</Status> : <When at={last_seen_at} /> },
            { label: "Actions", render: ({ id, current, user_agent }) => current ? "" : <Button variant="ghost" busy={end.isPending && end.variables === id} aria-label={`Sign out ${deviceName(user_agent)}`} onClick={() => end.mutate(id)}>Sign out</Button> },
          ]} />
        : <EmptyState>No browser is signed in.</EmptyState>}
      {sessions.some(({ current }) => !current) && (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t p-3.5">
          <p className="min-w-0 flex-1 basis-72 text-body text-muted-foreground">This browser stays signed in.</p>
          <Button variant="outline" busy={endOthers.isPending} onClick={() => endOthers.mutate()}>Sign out all other devices</Button>
        </div>
      )}
    </Tray>
  )
}
