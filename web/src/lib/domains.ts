import type { DomainDTO } from "@/api"
import type { Tone } from "@/components/status"

/** People paste addresses such as "https://Shop.example.com/". The server wants only the name. */
export function domainName(text: string) {
  return text.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#:].*$/, "").replace(/\.$/, "")
}

/** The "name" field of a DNS record: the part before the domain itself. */
export function dnsName(domain: string) {
  return domain.split(".").slice(0, -2).join(".") || "@"
}

/** A name that opens only on the computer HostForge runs on. It needs no certificate and no DNS record. */
export function isLocalName(name: string) {
  return name.endsWith(".localhost")
}

export function isReady({ domain_name, publish_state, ssl_status }: DomainDTO) {
  return publish_state === "published" && (ssl_status === "ACTIVE" || isLocalName(domain_name))
}

type Fact = { tone: Tone; label: string }

export function routed({ publish_state }: DomainDTO): Fact {
  if (publish_state === "published") return { tone: "good", label: "Yes" }
  return publish_state === "invalid" ? { tone: "bad", label: "Failed" } : { tone: "off", label: "Not yet" }
}

export function certificate({ domain_name, ssl_status }: DomainDTO): Fact {
  if (isLocalName(domain_name)) return { tone: "off", label: "Not needed" }
  if (ssl_status === "ACTIVE") return { tone: "good", label: "Active" }
  return ssl_status === "ERROR" ? { tone: "bad", label: "Failed" } : { tone: "off", label: "Waiting" }
}
