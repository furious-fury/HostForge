package config

import (
	"net/netip"
	"strings"
)

// FreeDomain is the parent of generated app addresses while no platform
// domain is set, such as "198-51-100-7.sslip.io", or "localhost" on a
// developer's computer. It is empty when the server has no known public IPv4:
// no public CA can reach a private address.
func (c *Config) FreeDomain() string {
	if c.LocalAppAddresses {
		return "localhost"
	}
	for _, raw := range []string{c.DNSServerIPv4, c.BootstrapPublicIP} {
		if ip, err := netip.ParseAddr(strings.TrimSpace(raw)); err == nil && ip.Is4() {
			return SslipDomainFor(raw)
		}
	}
	return ""
}

// SslipDomainFor is the sslip.io domain of one address.
func SslipDomainFor(raw string) string {
	ip, err := netip.ParseAddr(strings.TrimSpace(raw))
	if err != nil || !ip.Is4() || !ip.IsGlobalUnicast() || ip.IsPrivate() {
		return ""
	}
	return strings.ReplaceAll(ip.String(), ".", "-") + ".sslip.io"
}

// FreeDashboardHost is the sslip.io name of the dashboard, or empty when this
// server cannot have one: its address is not public, or HostForge does not
// manage the Caddy that serves the dashboard.
func (c *Config) FreeDashboardHost() string {
	domain := c.FreeDomain()
	if domain == "" || c.LocalAppAddresses || !c.BootstrapEnabled ||
		strings.TrimSpace(c.CaddyRootConfig) == "" || strings.TrimSpace(c.CaddyControlPlanePath) == "" {
		return ""
	}
	return "hostforge." + domain
}
