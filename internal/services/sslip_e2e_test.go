//go:build e2e

package services_test

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/furious-fury/HostForge/internal/models"
	"github.com/furious-fury/HostForge/internal/repository"
)

// TestSslipAddressEndToEnd deploys with no domain configured at all. The app
// must open over HTTP while its certificate is missing, and over HTTPS after.
func TestSslipAddressEndToEnd(t *testing.T) {
	h, caddy := newRoutedHarness(t)
	h.useSslip()
	// HostForge checks certificates against the system's authorities. Go reads
	// this once per process, so only one test may rely on it.
	t.Setenv("SSL_CERT_FILE", caddy.caPath)

	h.commitVersion("v1")
	h.deploy()
	address := h.generatedDomain()
	if !strings.HasSuffix(address.DomainName, ".198-51-100-7.sslip.io") {
		t.Fatalf("generated address = %q", address.DomainName)
	}

	// The periodic pass is off, so this stays the first pass's answer: at that
	// moment Caddy had not even heard of the domain.
	eventually(t, "the app over HTTP", func() error {
		status, _, body, err := getHTTP(address.DomainName, "/")
		if err == nil && (status != http.StatusOK || body != "v1") {
			err = fmt.Errorf("status %d, body %q", status, body)
		}
		return err
	})
	if address = h.generatedDomain(); address.SSLStatus != models.SSLStatusPending || address.URL != "http://"+address.DomainName {
		t.Fatalf("before the certificate: %+v", address)
	}

	caddy.waitForVersion(address.DomainName, "v1")
	caddy.reconciler.Notify()
	eventually(t, "HTTP to redirect", func() error {
		status, location, _, err := getHTTP(address.DomainName, "/page?q=1")
		if want := "https://" + address.DomainName + "/page?q=1"; err == nil && (status != http.StatusFound || location != want) {
			err = fmt.Errorf("status %d, location %q", status, location)
		}
		return err
	})
	if current := h.generatedDomain(); current.SSLStatus != models.SSLStatusActive || current.URL != "https://"+address.DomainName {
		t.Fatalf("after the certificate: %+v", current)
	}

	h.commitVersion("v2")
	h.deploy()
	caddy.waitForVersion(address.DomainName, "v2")
	if current := h.generatedDomain(); current.ID != address.ID || current.DomainName != address.DomainName {
		t.Fatalf("a redeploy changed the address: %+v", current)
	}
}

// TestSslipAddressWithHTTPPortTakenEndToEnd covers a server where another
// program owns the HTTP port. HTTPS routes must keep updating.
func TestSslipAddressWithHTTPPortTakenEndToEnd(t *testing.T) {
	listener, err := net.Listen("tcp", ":"+strconv.Itoa(caddyHTTPPort))
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()

	h, caddy := newRoutedHarness(t)
	h.useSslip()
	const custom = "app.e2e.test"
	customID := h.addDomain(custom)
	h.commitVersion("v1")
	h.deploy()
	caddy.waitForVersion(custom, "v1")
	caddy.waitForVersion(h.generatedDomain().DomainName, "v1")
	h.waitForPublishState(customID, models.PublishStatePublished)
}

func (h *deployHarness) useSslip() {
	h.cfg.BootstrapPublicIP = "198.51.100.7"
	_, port, _ := net.SplitHostPort(caddyHTTPSAddress)
	h.cfg.BootstrapHTTPSPort, _ = strconv.Atoi(port)
}

func (h *deployHarness) generatedDomain() repository.ServiceDomain {
	h.t.Helper()
	domains, err := h.store.ListServiceDomains(h.ctx, h.target.Application.ID, h.target.Environment.ID, h.target.Service.ID)
	if err != nil {
		h.t.Fatal(err)
	}
	for _, domain := range domains {
		if domain.Kind == "platform" {
			return domain
		}
	}
	h.t.Fatal("no generated address")
	return repository.ServiceDomain{}
}

// getHTTP requests http://domain from the local Caddy, following no redirect.
func getHTTP(domain, path string) (status int, location, body string, err error) {
	client := &http.Client{
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		Transport: &http.Transport{
			DisableKeepAlives: true,
			DialContext: func(ctx context.Context, network, _ string) (net.Conn, error) {
				return (&net.Dialer{}).DialContext(ctx, network, fmt.Sprintf("127.0.0.1:%d", caddyHTTPPort))
			},
		},
	}
	response, err := client.Get("http://" + domain + path)
	if err != nil {
		return 0, "", "", err
	}
	defer response.Body.Close()
	content, err := io.ReadAll(response.Body)
	return response.StatusCode, response.Header.Get("Location"), strings.TrimSpace(string(content)), err
}
