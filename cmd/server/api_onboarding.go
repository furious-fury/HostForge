package main

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/furious-fury/HostForge/internal/caddy"
	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/dnsops"
	"github.com/furious-fury/HostForge/internal/models"
	"github.com/furious-fury/HostForge/internal/repository"
)

// onboardingChange is one step of the guided setup. A request has one of them.
type onboardingChange struct {
	PlatformDomain string `json:"platform_domain"`
	FreeAddress    bool   `json:"free_address"`
	Finished       bool   `json:"finished"`
}

func (s *server) handleOnboardingRoutes(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		state, err := s.store.GetOnboardingState(r.Context())
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "onboarding_state_failed"})
			return
		}
		host, addressSet := dashboardAddress(s.cfg, state)
		writeJSON(w, http.StatusOK, map[string]any{"onboarding": map[string]any{
			"bootstrap_enabled":   s.cfg.BootstrapEnabled && !state.BootstrapComplete,
			"bootstrap_public_ip": s.cfg.BootstrapPublicIP, "bootstrap_https_port": s.cfg.BootstrapHTTPSPort,
			"bootstrap_expires_at": s.cfg.BootstrapExpiresAt, "github_app_complete": state.GitHubAppComplete,
			"platform_domain": state.PlatformDomain, "permanent_ingress_complete": state.PermanentIngressComplete,
			"bootstrap_complete": state.BootstrapComplete, "completed_at": state.CompletedAt,
			"address": host, "address_set": addressSet, "free_address": s.cfg.FreeDashboardHost(),
			"finished": !state.SetupFinishedAt.IsZero(),
		}})
	case http.MethodPatch:
		s.handleOnboardingChange(w, r)
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
	}
}

// dashboardAddress is the name that the dashboard has now, if any. The setup
// asks for an address only when HostForge manages the ingress itself: a
// developer's computer, or a server behind another proxy, has its own.
func dashboardAddress(cfg *config.Config, state models.OnboardingState) (host string, set bool) {
	if state.PlatformDomain != "" {
		return state.PlatformDomain, true
	}
	if free := cfg.FreeDashboardHost(); state.FreeAddress && free != "" {
		return free, true
	}
	return "", !cfg.BootstrapEnabled
}

func (s *server) handleOnboardingChange(w http.ResponseWriter, r *http.Request) {
	var in onboardingChange
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_json"})
		return
	}
	if in.Finished {
		if err := s.store.FinishSetup(r.Context()); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "onboarding_completion_failed"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
		return
	}
	if in.FreeAddress {
		s.useFreeAddress(w, r)
		return
	}
	domain := strings.ToLower(strings.TrimSpace(in.PlatformDomain))
	if err := dnsops.ValidateDomainName(domain); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_platform_domain"})
		return
	}
	state, err := s.store.GetOnboardingState(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "onboarding_state_failed"})
		return
	}
	if state.BootstrapComplete {
		writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "bootstrap_already_complete"})
		return
	}
	s.registerPlatformDomain(w, r, domain)
}

// useFreeAddress serves the dashboard on its sslip.io name, beside the bare IP.
func (s *server) useFreeAddress(w http.ResponseWriter, r *http.Request) {
	s.databaseGatewayDomainMu.Lock()
	defer s.databaseGatewayDomainMu.Unlock()

	state, err := s.store.GetOnboardingState(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "onboarding_state_failed"})
		return
	}
	if state.PlatformDomain != "" {
		writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "platform_domain_already_set"})
		return
	}
	host := s.cfg.FreeDashboardHost()
	if host == "" {
		writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "free_address_unavailable"})
		return
	}
	domains, err := s.store.ListAllDomains(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "domains_lookup_failed"})
		return
	}
	for _, domain := range domains {
		if strings.EqualFold(domain.DomainName, host) {
			writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "free_address_in_use"})
			return
		}
	}
	if err := replaceControlPlane(r.Context(), s.cfg, freeControlPlane(s.cfg)); err != nil {
		s.requestLog(r).Error("free dashboard address failed", "host", host, "error", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"status": "error", "error": "free_address_failed"})
		return
	}
	if err := s.store.UseFreeAddress(r.Context()); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "onboarding_state_failed"})
		return
	}
	if !state.FreeAddress {
		_ = s.store.RecordPlatformEvent(r.Context(), repository.PlatformEventInput{EventType: "configuration", Status: "updated", Actor: "operator", Message: "Platform domain changed", Detail: host})
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "address": host})
}

func freeControlPlane(cfg *config.Config) string {
	return caddy.RenderFreeControlPlaneConfig(cfg.FreeDashboardHost(), cfg.BootstrapPublicIP, cfg.BootstrapHTTPSPort)
}

func replaceControlPlane(ctx context.Context, cfg *config.Config, content string) error {
	return caddy.ReplaceManagedConfig(ctx, cfg.CaddyBin, cfg.CaddyControlPlanePath, cfg.CaddyRootConfig, content)
}

// restoreFreeAddress writes the route of the free address again when it does
// not fit any more, such as after the server got another IP address.
func restoreFreeAddress(ctx context.Context, cfg *config.Config, store *repository.Store) error {
	state, err := store.GetOnboardingState(ctx)
	if err != nil || !state.FreeAddress || state.PlatformDomain != "" || cfg.FreeDashboardHost() == "" {
		return err
	}
	want := freeControlPlane(cfg)
	if current, err := os.ReadFile(cfg.CaddyControlPlanePath); err == nil && string(current) == want {
		return nil
	}
	return replaceControlPlane(ctx, cfg, want)
}

// registerPlatformDomain gives a server its first own domain. The route with
// the bare IP, and the free address, stop.
func (s *server) registerPlatformDomain(w http.ResponseWriter, r *http.Request, domain string) {
	s.databaseGatewayDomainMu.Lock()
	defer s.databaseGatewayDomainMu.Unlock()

	expectedIPv4 := strings.TrimSpace(s.cfg.DNSServerIPv4)
	if parsed := net.ParseIP(expectedIPv4); parsed == nil || parsed.To4() == nil {
		expectedIPv4 = strings.TrimSpace(s.cfg.BootstrapPublicIP)
	}
	if parsed := net.ParseIP(expectedIPv4); parsed == nil || parsed.To4() == nil {
		expectedIPv4, _, _ = dnsops.ResolveExpectedIPv4(r.Context(), s.cfg)
	}
	if expectedIPv4 == "" {
		writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "expected_public_ipv4_unavailable"})
		return
	}
	names := platformDNSNames(domain)
	checks := dnsops.CheckRegistrarARecords(r.Context(), names, expectedIPv4, time.Duration(s.cfg.DNSDetectTimeoutMS)*time.Millisecond)
	if checks[0].Status != "ok" || checks[1].Status != "ok" {
		writeJSON(w, http.StatusConflict, map[string]any{
			"status": "error", "error": "platform_dns_not_ready",
			"expected_ipv4": expectedIPv4,
			"hostnames":     map[string]string{"apex": names[0], "wildcard": names[1]},
			"checks":        map[string]string{"apex": checks[0].Status, "wildcard": checks[1].Status},
			"resolved_ipv4": map[string][]string{"apex": checks[0].ResolvedIPv4, "wildcard": checks[1].ResolvedIPv4},
		})
		return
	}
	if strings.TrimSpace(s.cfg.CaddyRootConfig) == "" {
		writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "caddy_root_config_required"})
		return
	}
	if err := replaceControlPlane(r.Context(), s.cfg, caddy.RenderPermanentControlPlaneConfig(domain)); err != nil {
		s.requestLog(r).Error("permanent control-plane caddy update failed", "domain", domain, "managed_path", s.cfg.CaddyControlPlanePath, "root_config", s.cfg.CaddyRootConfig, "error", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"status": "error", "error": "permanent_https_provision_failed", "message": "Caddy could not apply the permanent platform route. Run the VPS update to migrate the managed Caddy layout, then retry."})
		return
	}
	if err := s.store.CompleteOnboarding(r.Context(), domain); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "onboarding_completion_failed"})
		return
	}
	if _, provisionErr := s.store.EnsureActivePlatformServiceDomains(r.Context(), ""); provisionErr != nil {
		s.requestLog(r).Warn("provision existing platform share domains failed", "error", provisionErr)
	}
	// Always: this also renames existing sslip.io addresses.
	if s.routeNotifier != nil {
		s.routeNotifier.Notify()
	}
	_ = s.store.RecordPlatformEvent(r.Context(), repository.PlatformEventInput{EventType: "configuration", Status: "completed", Actor: "operator", Message: "Platform domain changed", Detail: domain})
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "bootstrap_disabled": true, "platform_domain": domain})
}
