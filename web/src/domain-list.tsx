import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useState } from "react"
import { Link } from "react-router-dom"

import { api, type DNSGuidanceDTO, type DomainDTO, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { AppSelect } from "@/components/app-select"
import { ConfirmationAction } from "@/components/confirmation-action"
import { CopyButton } from "@/components/copy-button"
import { DataTable } from "@/components/data-table"
import { Facts } from "@/components/facts"
import { Field } from "@/components/field"
import { PencilSimpleIcon, PlusIcon, TrashIcon } from "@/components/icons"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status, type Tone } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { WebAddress } from "@/components/web-address"
import { dnsName, domainName } from "@/lib/domains"
import { errorText } from "@/lib/format"
import { type ServicePlace, serviceTabPath, textLink } from "@/lib/links"
import { useRefreshServices } from "@/project-queries"
import { useToast } from "@/toast-provider"

type DNSCheck = NonNullable<DNSGuidanceDTO["checks"]>[number]

type App = { id: string; name: string }

type DomainsProps = Omit<ServicePlace, "serviceID"> & {
  /** Only the domains of this app. Without it, the page shows every app of the environment. */
  serviceID?: string
  /** The apps a domain can go to. */
  apps: App[]
  /** What to say when there are none. */
  empty: string
}

/** The domains of one app or of one environment, with what each one still needs. */
export function Domains({ projectID, environmentID, serviceID, apps, empty }: DomainsProps) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const refreshServices = useRefreshServices()
  const domainsKey = queryKeys.domains(projectID, environmentID, serviceID)
  const query = useQuery({
    queryKey: domainsKey,
    queryFn: ({ signal }) => api.domains(projectID, environmentID, serviceID, signal),
    refetchInterval: ({ state }) => state.data?.domains.every(isReady) ? 30_000 : 5_000,
  })
  const domains = query.data?.domains ?? []
  const custom = domains.filter(({ kind }) => kind !== "platform")
  // Asking DNS takes seconds, so the list does not wait for it.
  const dns = useQuery({
    queryKey: [...domainsKey, "dns", custom.map(({ domain_name }) => domain_name).join()],
    queryFn: ({ signal }) => api.domains(projectID, environmentID, serviceID, signal, true),
    enabled: custom.length > 0,
    refetchInterval: ({ state }) => state.data?.dns_guidance.checks?.every(({ status }) => status === "ok") ? false : 30_000,
  })
  const checkOf = (domain: DomainDTO) => dns.data?.dns_guidance.checks?.find(({ hostname }) => hostname === domain.domain_name)
  // "new", or the ID of the domain that changes.
  const [open, setOpen] = useState<string>()
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: domainsKey }), refreshServices()])

  const save = useMutation({
    mutationFn: ({ id, name, app }: { id: string; name: string; app: string }) => {
      const input = { domain_name: name, service_id: app }
      return id === "new" ? api.createDomain(projectID, environmentID, input) : api.updateDomain(projectID, environmentID, id, input)
    },
    onSuccess: async (_, { name }) => { toast(`${name} saved. It works when its DNS record points here.`); setOpen(undefined); await refresh() },
  })
  const remove = useMutation({
    mutationFn: ({ id }: DomainDTO) => api.deleteDomain(projectID, environmentID, id),
    onSuccess: async (_, { domain_name }) => { toast(`${domain_name} deleted.`); await refresh() },
    onError: (error, { domain_name }) => toast(`Could not delete ${domain_name}. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })

  if (!query.data) return <Tray title="Domains">{query.isError ? <LoadError what="the domains" onRetry={() => void query.refetch()} /> : <LoadingRows label="Loading the domains" />}</Tray>

  const guidance = query.data.dns_guidance
  const edited = domains.find(({ id }) => id === open)
  const show = (form: string) => { save.reset(); setOpen(form) }
  const columns = [
    { label: "Address", render: (domain: DomainDTO) => <><WebAddress url={domain.url} copy />{domain.kind === "platform" && <span className="block text-small font-normal text-muted-foreground">Free address</span>}</> },
    ...(serviceID ? [] : [{ label: "App", render: ({ service_id }: DomainDTO) => <Link to={serviceTabPath({ projectID, environmentID, serviceID: service_id }, "domains")} className={textLink}>{apps.find(({ id }) => id === service_id)?.name ?? "Open"}</Link> }]),
    { label: "Routed", render: (domain: DomainDTO) => { const { tone, label } = routed(domain); return <Status tone={tone}>{label}</Status> } },
    { label: "Certificate", render: (domain: DomainDTO) => { const { tone, label } = certificates[domain.ssl_status]; return <Status tone={tone}>{label}</Status> } },
    { label: "Actions", render: (domain: DomainDTO) => domain.kind === "platform"
      ? "Made by HostForge"
      : (
        <span className="flex justify-end md:-mx-3 md:-my-1.5 md:justify-start">
          <Button variant="ghost" size="icon" title="Edit" aria-label={`Edit ${domain.domain_name}`} onClick={() => show(domain.id)}><PencilSimpleIcon /></Button>
          <ConfirmationAction destructive title={`Delete ${domain.domain_name}?`} description="Visitors cannot open the app at this address any more. The app keeps running." confirmLabel="Delete" onConfirm={() => remove.mutate(domain)} trigger={<Button variant="ghost" size="icon" title="Delete" aria-label={`Delete ${domain.domain_name}`} disabled={remove.isPending}><TrashIcon /></Button>} />
        </span>
      ) },
  ]
  const add = <Button variant="outline" onClick={() => show("new")}><PlusIcon />Add domain</Button>

  return (
    <>
      {domains.map((domain) => <DomainProblem key={domain.id} domain={domain} check={checkOf(domain)} />)}
      {open && <DomainForm key={open} current={edited} apps={apps} startWith={serviceID} ipv4={guidance.ipv4} busy={save.isPending} error={save.error} onSave={(name, app) => save.mutate({ id: open, name, app })} onClose={() => setOpen(undefined)} />}
      <Tray title="Domains" aside={domains.length > 0 && apps.length > 0 && !open && <button type="button" onClick={() => show("new")} className={textLink}>Add domain</button>}>
        {domains.length === 0
          ? <EmptyState action={!open && apps.length > 0 && add}>{empty}</EmptyState>
          : <DataTable label="Domains" columns={columns} rows={domains} rowKey={({ id }) => id} />}
        {domains.some(({ url }) => url.startsWith("http://")) && <p className="border-t px-3.5 py-2.5 text-small text-muted-foreground">An address uses HTTP until its certificate is there. HostForge keeps trying.</p>}
      </Tray>
      {custom.length > 0 && <DNSRecords domains={custom} guidance={guidance} checkOf={checkOf} busy={dns.isFetching} failed={dns.isError} onCheck={() => void dns.refetch()} />}
    </>
  )
}

function isReady({ publish_state, ssl_status }: DomainDTO) {
  return publish_state === "published" && ssl_status === "ACTIVE"
}

type Fact = { tone: Tone; label: string }

function routed({ publish_state }: DomainDTO): Fact {
  if (publish_state === "published") return { tone: "good", label: "Yes" }
  return publish_state === "invalid" ? { tone: "bad", label: "Failed" } : { tone: "off", label: "Not yet" }
}

const certificates: Record<DomainDTO["ssl_status"], Fact> = {
  ACTIVE: { tone: "good", label: "Active" },
  PENDING: { tone: "off", label: "Waiting" },
  ERROR: { tone: "bad", label: "Failed" },
}

/** The message as the server gave it, then what to change. */
function DomainProblem({ domain, check }: { domain: DomainDTO; check?: DNSCheck }) {
  if (domain.publish_state === "invalid") return <Alert title={`${domain.domain_name} does not work`}>{domain.publish_error || "The web server did not accept it."} Edit the domain, or delete it. Your other addresses still work.</Alert>
  if (domain.ssl_status !== "ERROR") return null
  return (
    <Alert title={`${domain.domain_name} has no certificate`}>
      {domain.last_cert_message && <p className="font-mono text-small">{domain.last_cert_message}</p>}
      <p>{!check || check.status === "ok" ? "Check that the firewall allows ports 80 and 443." : "Its DNS record does not point here. Change the record below."} HostForge tries again by itself.</p>
    </Alert>
  )
}

const knownErrors: Record<string, string> = {
  duplicate_domain: "HostForge already uses this domain for an app.",
  domain_name_invalid: "Write a name such as shop.example.com.",
  domain_name_too_long: "This name is too long for a domain.",
}

type DomainFormProps = {
  current?: DomainDTO
  apps: App[]
  startWith?: string
  ipv4?: string
  busy: boolean
  error: Error | null
  onSave: (name: string, app: string) => void
  onClose: () => void
}

function DomainForm({ current, apps, startWith, ipv4, busy, error, onSave, onClose }: DomainFormProps) {
  const [text, setText] = useState(current?.domain_name ?? "")
  // One app is not a choice. With more, nothing is chosen for you.
  const [app, setApp] = useState(current?.service_id ?? startWith ?? (apps.length === 1 ? apps[0].id : ""))
  const name = domainName(text)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSave(name, app)
  }

  return (
    <Tray title={current ? `Edit ${current.domain_name}` : "Add a domain"}>
      <form onSubmit={submit} className="flex flex-col">
        <div className="grid items-start gap-4 p-3.5 md:grid-cols-2">
          <Field label="Domain" hint="A domain that you own." error={error ? knownErrors[error.message] ?? errorText(error) : undefined}>
            {(control) => <Input {...control} autoFocus value={text} onChange={(event) => setText(event.target.value)} placeholder="shop.example.com" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} className="font-mono" />}
          </Field>
          {!startWith && apps.length > 1 && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <p className="text-body font-semibold">App</p>
              <AppSelect aria-label="App" options={apps.map(({ id, name: label }) => ({ value: id, label }))} value={app} onValueChange={setApp} placeholder="Choose an app" className="w-full" />
            </div>
          )}
        </div>
        {name.includes(".") && ipv4 && (
          <div className="border-t">
            <p className="px-3.5 pt-3.5 text-body">Create this DNS record where you manage {name.split(".").slice(-2).join(".")}:</p>
            <Facts items={[
              { label: "Type", value: "A", mono: true },
              { label: "Name", value: dnsName(name), mono: true },
              { label: "Value", value: <Copyable text={ipv4} />, mono: true },
            ]} />
          </div>
        )}
        <div className="flex flex-wrap gap-2 border-t p-3.5">
          <Button type="submit" busy={busy} disabled={!name || !app || (name === current?.domain_name && app === current.service_id)}>{current ? "Save domain" : "Add domain"}</Button>
          <Button type="button" variant="quiet" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Tray>
  )
}

function Copyable({ text }: { text: string }) {
  return <span className="inline-flex max-w-full items-center gap-1"><span className="min-w-0 wrap-anywhere">{text}</span><CopyButton text={text} label={`Copy ${text}`} /></span>
}

type DNSRow = { key: string; domain: string; type: string; name: string; value: string; check?: DNSCheck }

function DNSRecords({ domains, guidance, checkOf, busy, failed, onCheck }: { domains: DomainDTO[]; guidance: DNSGuidanceDTO; checkOf: (domain: DomainDTO) => DNSCheck | undefined; busy: boolean; failed: boolean; onCheck: () => void }) {
  const addresses = [{ type: "A", value: guidance.ipv4 }, { type: "AAAA", value: guidance.ipv6 }]
  const rows = domains.flatMap((domain) => addresses.flatMap(({ type, value }): DNSRow[] => value ? [{ key: domain.id + type, domain: domain.domain_name, type, name: dnsName(domain.domain_name), value, check: type === "A" ? checkOf(domain) : undefined }] : []))
  const columns = [
    { label: "Domain", render: (row: DNSRow) => <span className="font-mono text-small">{row.domain}</span> },
    { label: "Type", render: (row: DNSRow) => row.type, mono: true },
    { label: "Name", render: (row: DNSRow) => row.name, mono: true },
    { label: "Value", render: (row: DNSRow) => <Copyable text={row.value} />, mono: true },
    { label: "DNS now", render: (row: DNSRow) => row.type === "AAAA" ? "Optional" : <DNSNow check={row.check} busy={busy} failed={failed} /> },
  ]
  return (
    <Tray title="DNS records" aside={<button type="button" disabled={busy} onClick={onCheck} className={textLink}>{busy ? "Checking" : "Check again"}</button>}>
      {rows.length
        ? <DataTable label="DNS records" columns={columns} rows={rows} rowKey={({ key }) => key} />
        : <EmptyState>{guidance.message || "HostForge does not know the public address of this server."}</EmptyState>}
      <p className="border-t px-3.5 py-2.5 text-small text-muted-foreground">Create these where you manage the domain. A change can take some time to reach everyone. Behind a proxy such as Cloudflare, DNS shows the address of the proxy.</p>
    </Tray>
  )
}

function DNSNow({ check, busy, failed }: { check?: DNSCheck; busy: boolean; failed: boolean }) {
  if (!check) return busy ? "Checking" : failed ? <Status tone="warning">Could not check</Status> : "Not checked"
  if (check.status === "ok") return <Status tone="good">Points here</Status>
  if (check.status === "unknown") return <Status tone="off">Unknown</Status>
  if (!check.resolved_ipv4.length) return <Status tone="warning">No record found</Status>
  return <><Status tone="warning">Points elsewhere</Status><span className="mt-1 block font-mono text-small">{check.resolved_ipv4.join(", ")}</span></>
}
