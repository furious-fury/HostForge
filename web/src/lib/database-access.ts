import type { DatabaseExternalConnectionDTO } from "@/api"

/** What the person types before every address on the internet can connect. */
export const openPhrase = "ALLOW PUBLIC ACCESS"

/** One address or network on each line. A single address needs no "/32". */
export function readAddresses(text: string) {
  return [...new Set(text.split(/[\s,]+/).filter(Boolean).map((address) => address.includes("/") ? address : `${address}/${address.includes(":") ? 128 : 32}`))]
}

export function shortAddress(address: string) {
  return address.replace(address.includes(":") ? /\/128$/ : /\/32$/, "")
}

export function isOpenToAll(addresses: readonly string[]) {
  return addresses.some((address) => address.endsWith("/0"))
}

export function isChanging({ status }: DatabaseExternalConnectionDTO) {
  return status === "pending" || status === "revoking"
}

export function isOpen({ status }: DatabaseExternalConnectionDTO) {
  return status === "active" || status === "rotating"
}

const errors: Record<string, string> = {
  database_gateways_disabled: "Outside access is off for this server.",
  database_gateway_platform_domain_required: "Set your own domain for HostForge in Settings first.",
  database_gateway_dns_mismatch: "The DNS name of the database does not point to this server yet.",
  database_gateway_port_occupied: "Another program on the server uses port 5432.",
  database_gateway_tls_unavailable: "The certificate for this address is not there yet. Try again in some minutes.",
  invalid_external_access_cidr: "Write IP addresses or networks, such as 203.0.113.24 or 203.0.113.0/24.",
  invalid_external_connection_state: "It changed in the meantime. Look at it again.",
}

export function accessError(code = "") {
  return errors[code] ?? (code ? `The server said: ${code.replaceAll("_", " ")}.` : "The server gave no reason.")
}
