package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// newSetupTestServer is a fresh server as the installer leaves it, with a
// Caddy that accepts everything.
func newSetupTestServer(t *testing.T) *server {
	t.Helper()
	s := newCaddyValidatingTestServer(t, "refused.example")
	dir := t.TempDir()
	s.cfg.BootstrapEnabled, s.cfg.BootstrapPublicIP, s.cfg.BootstrapHTTPSPort = true, "8.8.4.4", 443
	s.cfg.CaddyControlPlanePath = filepath.Join(dir, "control-plane.caddy")
	if err := os.WriteFile(s.cfg.CaddyControlPlanePath, []byte("https://8.8.4.4 {\n}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	return s
}

func onboarding(t *testing.T, s *server) map[string]any {
	t.Helper()
	recorder := httptest.NewRecorder()
	s.handleOnboardingRoutes(recorder, httptest.NewRequest(http.MethodGet, "/api/onboarding", nil))
	if recorder.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", recorder.Code, recorder.Body)
	}
	return decodeResponse(t, recorder)["onboarding"].(map[string]any)
}

func changeOnboarding(s *server, body string) *httptest.ResponseRecorder {
	recorder := httptest.NewRecorder()
	s.handleOnboardingRoutes(recorder, httptest.NewRequest(http.MethodPatch, "/api/onboarding", strings.NewReader(body)))
	return recorder
}

func TestSetupWithTheFreeAddressNeedsNoDomainAndNoGitHub(t *testing.T) {
	s := newSetupTestServer(t)
	if got := onboarding(t, s); got["address_set"] != false || got["address"] != "" || got["free_address"] != "hostforge.8-8-4-4.sslip.io" || got["finished"] != false {
		t.Fatalf("fresh server=%v", got)
	}
	if recorder := changeOnboarding(s, `{"free_address":true}`); recorder.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", recorder.Code, recorder.Body)
	}
	if got := onboarding(t, s); got["address_set"] != true || got["address"] != "hostforge.8-8-4-4.sslip.io" || got["finished"] != false {
		t.Fatalf("after the free address=%v", got)
	}
	routes, err := os.ReadFile(s.cfg.CaddyControlPlanePath)
	if err != nil {
		t.Fatal(err)
	}
	// The bare IP keeps working, for a day without sslip.io or a certificate.
	for _, want := range []string{"https://hostforge.8-8-4-4.sslip.io {", "https://8.8.4.4 {\n\ttls internal"} {
		if !strings.Contains(string(routes), want) {
			t.Fatalf("routes miss %q:\n%s", want, routes)
		}
	}

	if recorder := changeOnboarding(s, `{"finished":true}`); recorder.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", recorder.Code, recorder.Body)
	}
	if got := onboarding(t, s); got["finished"] != true {
		t.Fatalf("after the end=%v", got)
	}
}

func TestFreeAddressFollowsTheServerToANewIP(t *testing.T) {
	s := newSetupTestServer(t)
	if err := restoreFreeAddress(context.Background(), s.cfg, s.store); err != nil {
		t.Fatal(err)
	}
	if routes, _ := os.ReadFile(s.cfg.CaddyControlPlanePath); strings.Contains(string(routes), "sslip.io") {
		t.Fatal("a server that did not choose the free address got one")
	}
	if recorder := changeOnboarding(s, `{"free_address":true}`); recorder.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", recorder.Code, recorder.Body)
	}
	s.cfg.BootstrapPublicIP = "9.9.9.9"
	if err := restoreFreeAddress(context.Background(), s.cfg, s.store); err != nil {
		t.Fatal(err)
	}
	routes, err := os.ReadFile(s.cfg.CaddyControlPlanePath)
	if err != nil || !strings.Contains(string(routes), "https://hostforge.9-9-9-9.sslip.io {") || strings.Contains(string(routes), "8-8-4-4") {
		t.Fatalf("err=%v routes:\n%s", err, routes)
	}
}

func TestFreeAddressIsRefusedWhereItCannotWork(t *testing.T) {
	s := newAPITestServer(t)
	assertAPIError(t, changeOnboarding(s, `{"free_address":true}`), http.StatusConflict, "free_address_unavailable")
	// Nothing asks for an address where HostForge does not manage the ingress.
	if got := onboarding(t, s); got["address_set"] != true || got["free_address"] != "" {
		t.Fatalf("own ingress=%v", got)
	}
	if err := s.store.CompleteOnboarding(context.Background(), "forge.example.com"); err != nil {
		t.Fatal(err)
	}
	assertAPIError(t, changeOnboarding(s, `{"free_address":true}`), http.StatusConflict, "platform_domain_already_set")
	assertAPIError(t, changeOnboarding(s, `{"platform_domain":"other.example.com"}`), http.StatusConflict, "bootstrap_already_complete")
}
