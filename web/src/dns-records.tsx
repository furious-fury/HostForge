import type { ReactNode } from "react"

import type { DNSCheckDTO } from "@/api"
import { CopyButton } from "@/components/copy-button"
import { DataTable } from "@/components/data-table"
import { Status } from "@/components/status"

export type DNSRow = { key: string; purpose: ReactNode; type: string; name: string; value: string; check?: DNSCheckDTO }

export const dnsAdvice = "Create these where you manage the domain. A change can take some time to reach everyone. Behind a proxy such as Cloudflare, DNS shows the address of the proxy."

/** Records to create, and what DNS answers now. `purpose` names the first column. */
export function DNSTable({ purpose, rows, busy, failed }: { purpose: string; rows: DNSRow[]; busy: boolean; failed: boolean }) {
  return (
    <DataTable label="DNS records" rows={rows} rowKey={({ key }) => key} columns={[
      { label: purpose, render: (row) => row.purpose },
      { label: "Type", render: (row) => row.type, mono: true },
      { label: "Name", render: (row) => row.name, mono: true },
      { label: "Value", render: (row) => <Copyable text={row.value} />, mono: true },
      { label: "DNS now", render: (row) => row.type === "AAAA" ? "Optional" : <DNSNow check={row.check} busy={busy} failed={failed} /> },
    ]} />
  )
}

export function Copyable({ text }: { text: string }) {
  return <span className="inline-flex max-w-full items-center gap-1"><span className="min-w-0 wrap-anywhere">{text}</span><CopyButton text={text} label={`Copy ${text}`} /></span>
}

function DNSNow({ check, busy, failed }: { check?: DNSCheckDTO; busy: boolean; failed: boolean }) {
  if (!check) return busy ? "Checking" : failed ? <Status tone="warning">Could not check</Status> : "Not checked"
  if (check.status === "ok") return <Status tone="good">Points here</Status>
  if (check.status === "unknown") return <Status tone="off">Unknown</Status>
  if (!check.resolved_ipv4.length) return <Status tone="warning">No record found</Status>
  return <><Status tone="warning">Points elsewhere</Status><span className="mt-1 block font-mono text-small">{check.resolved_ipv4.join(", ")}</span></>
}
