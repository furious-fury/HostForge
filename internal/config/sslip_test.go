package config

import "testing"

func TestFreeDomain(t *testing.T) {
	for name, test := range map[string]struct{ override, bootstrap, want string }{
		"bootstrap address": {"", "198.51.100.7", "198-51-100-7.sslip.io"},
		"override wins":     {"203.0.113.9", "198.51.100.7", "203-0-113-9.sslip.io"},
		"invalid override":  {"nonsense", "198.51.100.7", "198-51-100-7.sslip.io"},
		"private address":   {"192.168.1.10", "", ""},
		"loopback address":  {"", "127.0.0.1", ""},
		"IPv6 address":      {"", "2001:db8::1", ""},
		"unknown address":   {"", "", ""},
	} {
		cfg := Config{DNSServerIPv4: test.override, BootstrapPublicIP: test.bootstrap}
		if got := cfg.FreeDomain(); got != test.want {
			t.Errorf("%s: got %q, want %q", name, got, test.want)
		}
	}
}

func TestFreeDomainIsLocalOnlyWhenAsked(t *testing.T) {
	cfg := Config{BootstrapPublicIP: "198.51.100.7", LocalAppAddresses: true}
	if got := cfg.FreeDomain(); got != "localhost" {
		t.Errorf("got %q, want localhost", got)
	}
	if got := (&Config{}).FreeDomain(); got != "" {
		t.Errorf("a server with an unknown address got %q", got)
	}
}
