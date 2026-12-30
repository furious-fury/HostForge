package models

import "strings"

const sslipSuffix = ".sslip.io"

// IsSslipDomain reports whether domain is resolved by the public sslip.io
// service, which maps any name containing an IP address to that address.
func IsSslipDomain(domain string) bool {
	return strings.HasSuffix(strings.ToLower(strings.TrimSpace(domain)), sslipSuffix)
}

// IsLocalDomain reports whether browsers send domain to the computer they run
// on. No public CA gives such a name a certificate, and it needs none.
func IsLocalDomain(domain string) bool {
	return strings.HasSuffix(strings.ToLower(strings.TrimSpace(domain)), ".localhost")
}

// DomainURL is the address that works for a visitor right now. Everyone using
// sslip.io shares its certificate rate limit, so a certificate can be late.
// Until one is served, the app is reachable over plain HTTP (ADR-0002 §22.3).
func DomainURL(domain, sslStatus string) string {
	if IsLocalDomain(domain) || IsSslipDomain(domain) && sslStatus != SSLStatusActive {
		return "http://" + domain
	}
	return "https://" + domain
}
