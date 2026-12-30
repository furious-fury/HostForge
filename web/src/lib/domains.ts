/** People paste addresses such as "https://Shop.example.com/". The server wants only the name. */
export function domainName(text: string) {
  return text.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#:].*$/, "").replace(/\.$/, "")
}

/** The "name" field of a DNS record: the part before the domain itself. */
export function dnsName(domain: string) {
  return domain.split(".").slice(0, -2).join(".") || "@"
}
