package config

import (
	"net/netip"
	"strings"
)

// SslipDomain is the parent of generated app addresses while no platform
// domain is set, such as "198-51-100-7.sslip.io". It is empty when the server
// has no known public IPv4: no public CA can reach a private address.
func (c *Config) SslipDomain() string {
	for _, raw := range []string{c.DNSServerIPv4, c.BootstrapPublicIP} {
		ip, err := netip.ParseAddr(strings.TrimSpace(raw))
		if err != nil || !ip.Is4() {
			continue
		}
		if !ip.IsGlobalUnicast() || ip.IsPrivate() {
			return ""
		}
		return strings.ReplaceAll(ip.String(), ".", "-") + ".sslip.io"
	}
	return ""
}
