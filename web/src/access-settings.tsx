import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Link } from "react-router-dom"

import { api, queryKeys, type SessionDTO } from "@/api"
import { DataTable } from "@/components/data-table"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { When } from "@/components/when"
import { AddressForGitHub, LinkGitHub, useAccess, useGitHubKnowsAddress } from "@/github-account"
import { deviceName } from "@/lib/device"
import { errorText } from "@/lib/format"
import { useToast } from "@/toast-provider"

const methods: Record<SessionDTO["method"], string> = { github: "GitHub", link: "Link from the server", secret: "Admin secret" }

/** Who signs in, and which browsers are signed in now. */
export function Access({ app }: { app?: { configured: boolean; slug?: string } }) {
  const access = useAccess()
  const known = useGitHubKnowsAddress()

  if (!access.data || !app) return <Tray title="Your GitHub account">{access.isError ? <LoadError what="your account" onRetry={() => void access.refetch()} /> : <LoadingRows label="Loading your account" />}</Tray>
  const { account, sessions } = access.data
  return (
    <>
      <Tray title="Your GitHub account">
        {!app.configured
          ? <EmptyState action={<Button asChild><Link to="/setup">Connect GitHub</Link></Button>}>Connect GitHub first. Then your GitHub account can sign in here, and you need no admin secret.</EmptyState>
          : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-3.5">
                <div className="min-w-0 flex-1 basis-72 text-body">
                  {account && <p className="font-semibold wrap-anywhere">{account.login}</p>}
                  <p className="max-w-prose text-muted-foreground">{account ? "Only this account can sign in to this server." : "Sign in with GitHub instead of the admin secret. After that, the secret works only for scripts."}</p>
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
