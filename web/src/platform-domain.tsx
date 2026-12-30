import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useState } from "react"

import { api, APIError, type PlatformDNSDTO, queryKeys } from "@/api"
import { ConfirmationAction } from "@/components/confirmation-action"
import { Field } from "@/components/field"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { dnsAdvice, DNSTable } from "@/dns-records"
import { dnsName, domainName } from "@/lib/domains"
import { errorText } from "@/lib/format"

const isReady = (dns?: PlatformDNSDTO) => dns?.dashboard.status === "ok" && dns.apps.status === "ok"

/** `waits` asks again by itself until both records are right. */
export function usePlatformDNS(domain: string, { waits = false } = {}) {
  return useQuery({
    queryKey: queryKeys.platformDNS(domain),
    queryFn: ({ signal }) => api.platformDNS(domain, signal),
    enabled: Boolean(domain),
    retry: false,
    refetchInterval: ({ state }) => waits && state.data?.ipv4 && !isReady(state.data) ? 10_000 : false,
  })
}

export function recordRows(domain: string, ipv4: string, dns?: PlatformDNSDTO) {
  return [
    { key: "dashboard", purpose: "This dashboard", type: "A", name: dnsName(domain), value: ipv4, check: dns?.dashboard },
    { key: "apps", purpose: "Your apps", type: "A", name: dnsName(`*.${domain}`), value: ipv4, check: dns?.apps },
  ]
}

const changeErrors: Record<string, string> = {
  invalid_platform_domain: "Write a name such as forge.example.com.",
  platform_dns_not_ready: "The DNS records do not point to this server yet. Nothing changed.",
  expected_public_ipv4_unavailable: "HostForge does not know the public address of this server, so it cannot check the DNS records. Nothing changed.",
  database_gateway_has_active_connections: "A database has outside access, and its URL uses this domain. Turn outside access off on every database first.",
  database_gateway_teardown_required: "HostForge still closes the outside access of a database. Try again in a minute.",
  caddy_root_config_required: "HostForge does not manage Caddy on this server, so it cannot set up the address.",
  permanent_https_provision_failed: "Caddy did not accept the new domain. Nothing changed.",
  platform_caddy_update_failed: "Caddy did not accept the new domain. HostForge went back to the old one.",
  platform_routes_update_failed: "Caddy did not accept the new domain. HostForge went back to the old one.",
}

type DomainFormProps = {
  /** The domain that apps use now. Their links stop, so a change asks first. Leave it out when there are no apps yet. */
  current?: string
  title: string
  action: string
  /** The code signs this browser in at the new address, once. */
  onMoved: (domain: string, code: string) => void
}

/** Your own domain for the dashboard and the apps: its two DNS records, then the move. */
export function DomainForm({ current, title, action, onMoved }: DomainFormProps) {
  const queryClient = useQueryClient()
  const [text, setText] = useState("")
  // The name that was checked last. Typing does not ask DNS at every letter.
  const [checked, setChecked] = useState("")
  const next = domainName(text)
  const plausible = /^[^.\s]+(\.[^.\s]+)+$/.test(next) && next !== current
  const dns = usePlatformDNS(checked, { waits: true })
  const answer = checked === next ? dns.data : undefined
  const ready = isReady(answer)
  const checkError = checked === next && dns.error instanceof APIError ? changeErrors[dns.error.code] ?? errorText(dns.error) : undefined

  const change = useMutation({
    // The old address can stop with the change, so the code comes first.
    mutationFn: async (domain: string) => {
      const { code } = await api.createSignInCode()
      return { ...await api.updatePlatformDomain(domain), code }
    },
    onSuccess: ({ platform_domain, code }) => {
      onMoved(platform_domain, code)
      // Every address of an app can be different now.
      void queryClient.invalidateQueries()
    },
    onError: (error) => { if (error instanceof APIError && error.code === "platform_dns_not_ready") void dns.refetch() },
  })
  const check = (event: FormEvent) => {
    event.preventDefault()
    if (!plausible) return
    if (checked === next) void dns.refetch()
    else setChecked(next)
  }

  return (
    <Tray title={title}>
      <form onSubmit={check}>
        <div className="grid items-start gap-x-6 gap-y-4 p-3.5 md:grid-cols-2">
          <Field label={current ? "New domain" : "Domain"} hint="A domain that you own." error={checkError}>
            {(control) => <Input {...control} value={text} onChange={(event) => { setText(event.target.value); change.reset() }} placeholder="forge.example.com" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} className="font-mono" />}
          </Field>
          <p className="max-w-prose text-body text-muted-foreground md:pt-7">
            {current
              ? `After a change, links to your apps under ${current} stop working. The apps get new ones. Domains that you added to an app stay the same.`
              : next && plausible ? `HostForge moves to ${next}, and your apps get names such as shop.${next}.` : "HostForge moves to this name, and your apps get names under it."}
          </p>
        </div>
        {answer?.ipv4 && (
          <div className="border-t">
            <DNSTable purpose="For" rows={recordRows(next, answer.ipv4, answer)} busy={dns.isFetching} failed={dns.isError} />
            {!ready && <p className="border-t px-3.5 py-2.5 text-small text-muted-foreground">{dnsAdvice} HostForge checks again by itself.</p>}
          </div>
        )}
        {answer && !answer.ipv4 && <p className="border-t p-3.5 text-body text-bad">{changeErrors.expected_public_ipv4_unavailable}</p>}
        <div className="flex flex-wrap items-center gap-2 border-t p-3.5">
          {ready && !current && <Button type="button" busy={change.isPending} onClick={() => change.mutate(next)}>{action}</Button>}
          {ready && current && (
            <ConfirmationAction
              title={`Move HostForge to ${next}?`}
              description={`This dashboard moves to https://${next}. Links to your apps under ${current} stop working.`}
              confirmLabel={action}
              onConfirm={() => change.mutate(next)}
              trigger={<Button type="button" busy={change.isPending}>{action}</Button>}
            />
          )}
          <Button type="submit" variant={ready ? "quiet" : current ? "outline" : "default"} busy={checked === next && dns.isFetching} disabled={!plausible || change.isPending}>{answer ? "Check again" : "Check DNS"}</Button>
          {change.error && <p role="alert" className="w-full text-body text-bad">{change.error instanceof APIError && changeErrors[change.error.code] || errorText(change.error)}</p>}
        </div>
      </form>
    </Tray>
  )
}
