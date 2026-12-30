import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useState } from "react"
import { Link } from "react-router-dom"

import { api, type DatabaseExternalConnectionDTO, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { ConfirmationAction } from "@/components/confirmation-action"
import { Facts } from "@/components/facts"
import { Field } from "@/components/field"
import { LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { accessError, isChanging, isOpen, isOpenToAll, openPhrase, readAddresses, shortAddress } from "@/lib/database-access"
import { knownTime } from "@/lib/format"
import { SecretURL } from "@/secret-url"
import { useToast } from "@/toast-provider"

/** One address for programs outside this server. Turn it on, copy it, turn it off. */
export function OutsideAccess({ instanceID, running }: { instanceID: string; running: boolean }) {
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState(false)
  // The address shows by itself after you turn it on here.
  const [opened, setOpened] = useState<string>()
  const queryKey = queryKeys.databaseExternalAccess(instanceID)
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey }), queryClient.invalidateQueries({ queryKey: queryKeys.databaseGateway("postgresql") })])
  const gateway = useQuery({ queryKey: queryKeys.databaseGateway("postgresql"), queryFn: ({ signal }) => api.databaseGateway("postgresql", signal), staleTime: 60_000 })
  const access = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.databaseExternalAccess(instanceID, signal),
    refetchInterval: ({ state }) => state.data?.external_access.connections.some(isChanging) ? 2_000 : 30_000,
  })

  if (!gateway.data) return <Tray title="Outside access">{gateway.isError ? <LoadError what="the outside access" onRetry={() => void gateway.refetch()} /> : <LoadingRows label="Loading the outside access" rows={1} />}</Tray>
  const { reserved_hostname: hostname, expected_ipv4: ipv4, gateway: shared } = gateway.data
  if (!access.data) return <Tray title="Outside access">{access.isError ? <LoadError what="the outside access" onRetry={() => void access.refetch()} /> : <LoadingRows label="Loading the outside access" rows={1} />}</Tray>

  const connections = access.data.external_access.connections.filter(({ status }) => status !== "revoked")
  if (connections.length) {
    return connections.map((connection) => (
      <Connection key={connection.id} connection={connection} showAtOnce={connection.id === opened} dns={hostname && ipv4 && !hostname.endsWith(".sslip.io") ? `${hostname} must point to ${ipv4} in your DNS.` : undefined} mine={access.data.client_ip} onChange={refresh} />
    ))
  }
  return (
    <Tray title="Outside access" aside={<Status tone="off">Off</Status>}>
      {asking
        ? <AddressForm instanceID={instanceID} mine={access.data.client_ip} sharedPort={shared && shared.desired_status !== "absent" ? shared.port : undefined} onSaved={async (id) => { setOpened(id); await refresh(); setAsking(false) }} onClose={() => setAsking(false)} />
        : (
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-body">
            <p className="max-w-prose min-w-0 flex-1 basis-64">{hostname ? "Only your apps can connect. Turn it on to get a URL for a tool on your computer or an app somewhere else." : "Only your apps can connect. HostForge does not know the public address of this server. Set a domain first."}</p>
            {hostname ? <Button variant="outline" disabled={!running} onClick={() => setAsking(true)}>Turn on</Button> : <Button asChild variant="outline"><Link to="/settings">Set a domain</Link></Button>}
          </div>
        )}
    </Tray>
  )
}

type ConnectionProps = { connection: DatabaseExternalConnectionDTO; showAtOnce: boolean; dns?: string; mine?: string; onChange: () => Promise<unknown> }

function Connection({ connection, showAtOnce, dns, mine, onChange }: ConnectionProps) {
  const toast = useToast()
  const { id, cidrs, status } = connection
  const open = isOpen(connection)
  const [editing, setEditing] = useState(false)
  const act = useMutation({
    mutationFn: (kind: "enable" | "revoke") => api.databaseExternalConnectionAction(id, kind, kind === "revoke" ? { confirmation: "REVOKE EXTERNAL CONNECTION" } : undefined),
    onSuccess: onChange,
    onError: (error) => toast(`Could not change the outside access. ${accessError(error.message)}`, { tone: "error", duration: 8000 }),
  })
  const pill = open
    ? <Status tone="good">On</Status>
    : isChanging(connection) ? <Status tone="running">{status === "pending" ? "Turning on" : "Turning off"}</Status> : status === "failed" ? <Status tone="bad">Failed</Status> : <Status tone="off">Off</Status>
  const ends = knownTime(connection.expires_at)

  return (
    <Tray title="Outside access" aside={pill}>
      {status === "failed" && <p role="alert" className="border-b px-3.5 py-2.5 text-body text-bad">{accessError(connection.last_error_code)}</p>}
      {editing
        ? <AddressForm connection={connection} mine={mine} onSaved={async () => { await onChange(); setEditing(false) }} onClose={() => setEditing(false)} />
        : (
          <>
            {open && <SecretURL label="External URL" hidden="••••••••••••••••" id={`${id}/${connection.current_generation}`} load={() => api.revealDatabaseExternalCredentials(id)} explain={(error) => accessError(error.message)} showAtOnce={showAtOnce} />}
            <Facts
              items={[
                { label: "Can connect", mono: true, value: isOpenToAll(cidrs) ? <Status tone="warning">The whole internet</Status> : cidrs.map(shortAddress).join(", ") },
                { label: "Last used", value: knownTime(connection.last_used_at) ? new Date(connection.last_used_at!).toLocaleString() : "Not yet" },
                ...(ends ? [{ label: "Ends", value: new Date(ends).toLocaleString() }] : []),
              ]}
            />
            {dns && status !== "revoking" && <p className="border-t px-3.5 py-2.5 text-small wrap-anywhere text-muted-foreground">{dns}</p>}
            {!isChanging(connection) && (
              <div className="flex flex-wrap gap-2 border-t p-3.5">
                {!open && status !== "expired" && <Button variant="outline" busy={act.isPending} onClick={() => act.mutate("enable")}>{status === "failed" ? "Try again" : "Turn on"}</Button>}
                <Button variant="quiet" onClick={() => setEditing(true)}>Change who can connect</Button>
                <ConfirmationAction destructive title="Turn off outside access?" description="Everything outside this server loses the connection at once, and the URL never works again. You get a new URL when you turn it on. Your apps are not affected." confirmLabel="Turn off" onConfirm={() => act.mutate("revoke")} trigger={<Button variant="quiet" disabled={act.isPending}>{open || status === "failed" ? "Turn off" : "Remove"}</Button>} />
              </div>
            )}
          </>
        )}
    </Tray>
  )
}

type AddressFormProps = { mine?: string; onSaved: (connectionID: string) => Promise<void>; onClose: () => void } & ({ instanceID: string; connection?: undefined; sharedPort?: number } | { connection: DatabaseExternalConnectionDTO; instanceID?: undefined; sharedPort?: undefined })

function AddressForm({ connection, instanceID, mine, sharedPort, onSaved, onClose }: AddressFormProps) {
  const [text, setText] = useState(() => (connection?.cidrs ?? (mine ? [mine] : [])).map(shortAddress).join("\n"))
  const [port, setPort] = useState(String(sharedPort ?? 5432))
  const [typed, setTyped] = useState("")
  const addresses = readAddresses(text)
  const openToAll = isOpenToAll(addresses)
  const badPort = !connection && !(Number(port) >= 1024 && Number(port) <= 65535)
  const save = useMutation({
    mutationFn: () => connection
      ? api.updateDatabaseExternalConnection(connection.id, { name: connection.name, profile: connection.permission_profile, cidrs: addresses, confirm_open_access: openToAll })
      // The same rights as your apps, so tools that change tables work too.
      : api.createDatabaseExternalConnection(instanceID, { name: "Outside access", profile: "migration", cidrs: addresses, port: Number(port), confirm_open_access: openToAll }),
    onSuccess: ({ connection: saved }) => onSaved(saved.id),
  })
  return (
    <form onSubmit={(event: FormEvent) => { event.preventDefault(); save.mutate() }}>
      <div className="flex flex-col gap-3 p-3.5 md:max-w-xl">
        {!connection && (
          <Field label="Port" error={badPort ? "Write a number from 1024 to 65535." : undefined} hint={sharedPort ? "All open databases use this port. To change it, turn off outside access for each of them first." : "If your provider has a firewall, open this port there too."}>
            {(control) => <Input {...control} autoFocus value={port} onChange={(event) => setPort(event.target.value.trim())} disabled={sharedPort !== undefined} inputMode="numeric" autoComplete="off" className="w-32 font-mono" />}
          </Field>
        )}
        <Field label="Who can connect" hint={connection || !mine ? "One IP address or network on each line." : "This is your address now. Add more, one on each line."}>
          {(control) => <Textarea {...control} autoFocus={!!connection} rows={2} value={text} onChange={(event) => setText(event.target.value)} placeholder="203.0.113.24" autoComplete="off" spellCheck={false} className="min-h-16 font-mono" />}
        </Field>
        {openToAll && (
          <>
            <Alert title="This opens the database to the whole internet">Anyone can try to sign in. Only the password protects the data.</Alert>
            <Field label={`Type ${openPhrase} to confirm`}>{(control) => <Input {...control} value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" className="font-mono" />}</Field>
          </>
        )}
      </div>
      <div className="flex flex-wrap gap-2 border-t p-3.5">
        <Button type="submit" busy={save.isPending} disabled={badPort || !addresses.length || (openToAll && typed !== openPhrase)}>{connection ? "Save" : "Turn on"}</Button>
        <Button type="button" variant="quiet" onClick={onClose}>Cancel</Button>
        {save.error && <p role="alert" className="w-full text-body text-bad">{accessError(save.error.message)}</p>}
      </div>
    </form>
  )
}
