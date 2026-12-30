package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/furious-fury/HostForge/internal/auth"
	"github.com/furious-fury/HostForge/internal/caddy"
	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/dnsops"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/services"
	"github.com/furious-fury/HostForge/internal/sysstatus"
	"github.com/furious-fury/HostForge/internal/version"
)

func (s *server) handleSettingsRoutes(w http.ResponseWriter, r *http.Request) {
	p := strings.TrimSuffix(r.URL.Path, "/")
	if p == "" {
		p = r.URL.Path
	}
	if p == "/api/settings" {
		if r.Method == http.MethodPatch {
			s.handleServerSettingsUpdate(w, r)
			return
		}
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
			return
		}
		s.handleSettingsGet(w, r)
		return
	}
	if p == "/api/settings/platform-domain" {
		if r.Method != http.MethodPatch {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
			return
		}
		s.handleSettingsPlatformDomainUpdate(w, r)
		return
	}
	if p == "/api/settings/platform-dns" {
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
			return
		}
		s.handleSettingsPlatformDNS(w, r)
		return
	}
	if strings.HasPrefix(p, "/api/settings/actions/") {
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
			return
		}
		action := strings.TrimSpace(strings.TrimPrefix(p, "/api/settings/actions/"))
		switch action {
		case "caddy-validate":
			s.handleSettingsActionCaddyValidate(w, r)
		case "caddy-sync":
			s.handleSettingsActionCaddySync(w, r)
		case "refresh-status":
			s.handleSettingsActionRefreshStatus(w, r)
		case "detect-public-ipv4":
			s.handleSettingsActionDetectPublicIPv4(w, r)
		default:
			writeJSON(w, http.StatusNotFound, map[string]string{"status": "error", "error": "route_not_found"})
		}
		return
	}
	writeJSON(w, http.StatusNotFound, map[string]string{"status": "error", "error": "route_not_found"})
}

func (s *server) handleSettingsGet(w http.ResponseWriter, r *http.Request) {
	settings, err := services.ServerSettings(r.Context(), s.store, s.cfg)
	if err != nil {
		s.requestLog(r).Error("read server settings failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "server_settings_read_failed"})
		return
	}
	payload := s.buildSettingsPayload(r)
	payload["server"] = settings
	writeJSON(w, http.StatusOK, payload)
}

// handleVersionGet serves GET /api/version, unauthenticated. It exposes the
// same build info block as /api/settings' "build" section and nothing else
// — no config, paths, or auth state — so it is safe without management auth.
func (s *server) handleVersionGet(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, buildVersionInfo())
}

// buildVersionInfo returns the release/build metadata block shared by
// GET /api/version and the "build" section of GET /api/settings.
func buildVersionInfo() map[string]any {
	now := time.Now().UTC()
	uptime := int64(0)
	if !serverStartedAt.IsZero() {
		uptime = int64(now.Sub(serverStartedAt).Seconds())
	}
	return map[string]any{
		"version":         version.String(),
		"version_display": version.Display(),
		"commit":          strings.TrimSpace(version.Commit),
		"build_time":      strings.TrimSpace(version.BuildTime),
		"go_version":      runtime.Version(),
		"os":              runtime.GOOS,
		"arch":            runtime.GOARCH,
		"pid":             os.Getpid(),
		"started_at":      serverStartedAt.UTC().Format(time.RFC3339),
		"uptime_seconds":  uptime,
	}
}

func (s *server) buildSettingsPayload(r *http.Request) map[string]any {
	cfg := s.cfg
	now := time.Now().UTC()

	scheme, _ := s.authenticateRequest(r)
	authBlock := map[string]any{
		"scheme": scheme,
	}
	if scheme == "session" {
		cookie, err := r.Cookie(cfg.SessionCookieName)
		if err == nil && strings.TrimSpace(cookie.Value) != "" {
			if claims, err := auth.VerifySignedSession(cfg.SessionSecret, cookie.Value, now); err == nil {
				authBlock["expires_at"] = time.Unix(claims.Expires, 0).UTC().Format(time.RFC3339)
				authBlock["subject"] = claims.Subject
			}
		}
	}

	dctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	ipv4, v4src, v4warn := dnsops.ResolveExpectedIPv4(dctx, cfg)

	dbPath := cfg.DBPath()
	dbSize := int64(-1)
	if st, err := os.Stat(dbPath); err == nil {
		dbSize = st.Size()
	}

	logsDir := cfg.LogsDir()
	logsSize := int64(-1)
	if sz, err := dirSizeBytes(logsDir); err == nil {
		logsSize = sz
	}

	build := buildVersionInfo()

	paths := map[string]any{
		"data_dir":            cfg.DataDir,
		"data_dir_env":        config.DataDirEnv,
		"logs_dir":            logsDir,
		"logs_dir_env":        config.LogsDirEnv,
		"db_path":             dbPath,
		"db_size_bytes":       dbSize,
		"logs_dir_size_bytes": logsSize,
	}

	network := map[string]any{
		"listen":             cfg.ListenAddr,
		"listen_env":         config.ListenEnv,
		"host_port":          cfg.HostPort,
		"host_port_env":      config.HostPortEnv,
		"port_start":         cfg.PortStart,
		"port_start_env":     config.PortStartEnv,
		"port_end":           cfg.PortEnd,
		"port_end_env":       config.PortEndEnv,
		"container_port":     cfg.ContainerPort,
		"container_port_env": config.ContainerPortEnv,
	}

	health := map[string]any{
		"path":             cfg.HealthPath,
		"path_env":         config.HealthPathEnv,
		"timeout_ms":       cfg.HealthTimeoutMS,
		"timeout_ms_env":   config.HealthTimeoutMSEnv,
		"retries":          cfg.HealthRetries,
		"retries_env":      config.HealthRetriesEnv,
		"interval_ms":      cfg.HealthIntervalMS,
		"interval_ms_env":  config.HealthIntervalMSEnv,
		"expected_min":     cfg.HealthExpectedMin,
		"expected_min_env": config.HealthExpectedMinEnv,
		"expected_max":     cfg.HealthExpectedMax,
		"expected_max_env": config.HealthExpectedMaxEnv,
	}

	caddyBlock := map[string]any{
		"bin":                          cfg.CaddyBin,
		"bin_env":                      config.CaddyBinEnv,
		"generated_path":               cfg.CaddyGeneratedPath,
		"generated_path_env":           config.CaddyGeneratedPathEnv,
		"control_plane_path":           cfg.CaddyControlPlanePath,
		"control_plane_path_env":       config.CaddyControlPlanePathEnv,
		"root_config":                  cfg.CaddyRootConfig,
		"root_config_env":              config.CaddyRootConfigEnv,
		"sync_caddy":                   cfg.SyncCaddy,
		"sync_caddy_env":               config.SyncCaddyEnv,
		"domain_sync_after_mutate":     cfg.DomainSyncAfterMutate,
		"domain_sync_after_mutate_env": config.DomainSyncAfterMutateEnv,
		"cert_poll_interval_sec":       cfg.CaddyCertPollIntervalSec,
		"cert_poll_interval_sec_env":   config.CaddyCertPollIntervalSecEnv,
		"admin_url":                    cfg.CaddyAdminURL,
		"admin_url_env":                config.CaddyAdminURLEnv,
		"storage_root":                 cfg.CaddyStorageRoot,
		"storage_root_env":             config.CaddyStorageRootEnv,
	}

	webhooks := map[string]any{
		"base_path":                 cfg.WebhookBasePath,
		"base_path_env":             config.WebhookBasePathEnv,
		"max_body_bytes":            cfg.WebhookMaxBodyBytes,
		"max_body_bytes_env":        config.WebhookMaxBodyBytesEnv,
		"async":                     cfg.WebhookAsync,
		"async_env":                 config.WebhookAsyncEnv,
		"rate_limit_per_minute":     cfg.WebhookRateLimitPerMinute,
		"rate_limit_per_minute_env": config.WebhookRateLimitPerMinuteEnv,
		"secret_set":                strings.TrimSpace(cfg.WebhookSecret) != "",
		"secret_env":                config.WebhookSecretEnv,
	}

	dns := map[string]any{
		"server_ipv4":           cfg.DNSServerIPv4,
		"server_ipv4_env":       config.DNSServerIPv4Env,
		"server_ipv6":           cfg.DNSServerIPv6,
		"server_ipv6_env":       config.DNSServerIPv6Env,
		"detect_url":            cfg.DNSDetectURL,
		"detect_url_env":        config.DNSDetectURLEnv,
		"detect_ipv6_url":       cfg.DNSDetectIPv6URL,
		"detect_ipv6_url_env":   config.DNSDetectIPv6URLEnv,
		"detect_timeout_ms":     cfg.DNSDetectTimeoutMS,
		"detect_timeout_ms_env": config.DNSDetectTimeoutMSEnv,
		"detected_ipv4":         ipv4,
		"detected_ipv4_source":  v4src,
		"detected_ipv4_warning": v4warn,
	}
	platform := map[string]any{"domain": "", "configured": false, "managed_domain_count": 0}
	if state, err := s.store.GetOnboardingState(r.Context()); err == nil {
		platform["domain"] = state.PlatformDomain
		platform["configured"] = state.BootstrapComplete && strings.TrimSpace(state.PlatformDomain) != ""
	}
	if domains, err := s.store.ListAllDomains(r.Context()); err == nil {
		count := 0
		for _, domain := range domains {
			if domain.Kind == "platform" {
				count++
			}
		}
		platform["managed_domain_count"] = count
	}

	session := map[string]any{
		"cookie_name":        cfg.SessionCookieName,
		"cookie_name_env":    config.SessionCookieNameEnv,
		"ttl_minutes":        cfg.SessionTTLMinutes,
		"ttl_minutes_env":    config.SessionTTLMinutesEnv,
		"cookie_secure":      cfg.SessionCookieSecure,
		"cookie_secure_env":  config.SessionCookieSecureEnv,
		"session_secret_set": strings.TrimSpace(cfg.SessionSecret) != "",
		"session_secret_env": config.SessionSecretEnv,
		"api_token_set":      strings.TrimSpace(cfg.APIToken) != "",
		"api_token_env":      config.APITokenEnv,
	}

	return map[string]any{
		"auth":     authBlock,
		"build":    build,
		"paths":    paths,
		"network":  network,
		"health":   health,
		"caddy":    caddyBlock,
		"webhooks": webhooks,
		"dns":      dns,
		"session":  session,
		"platform": platform,
	}
}

// platformDNSNames are the names that must point to this server: the dashboard,
// and one that stands for every app below it.
func platformDNSNames(domain string) []string {
	return []string{domain, "hostforge-wildcard-check." + domain}
}

// handleSettingsPlatformDNS looks up the DNS records of the platform domain, or
// of the one in ?domain= before a change to it. It changes nothing.
func (s *server) handleSettingsPlatformDNS(w http.ResponseWriter, r *http.Request) {
	domain := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("domain")))
	if domain == "" {
		state, err := s.store.GetOnboardingState(r.Context())
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "onboarding_state_failed"})
			return
		}
		if domain = strings.TrimSpace(state.PlatformDomain); domain == "" {
			writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "platform_domain_not_configured"})
			return
		}
	}
	if err := dnsops.ValidateDomainName(domain); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_platform_domain"})
		return
	}
	ipv4, _, _ := dnsops.ResolveExpectedIPv4(r.Context(), s.cfg)
	checks := dnsops.CheckRegistrarARecords(r.Context(), platformDNSNames(domain), ipv4, time.Duration(s.cfg.DNSDetectTimeoutMS)*time.Millisecond)
	writeJSON(w, http.StatusOK, map[string]any{"domain": domain, "ipv4": ipv4, "dashboard": checks[0], "apps": checks[1]})
}

type platformDomainUpdateRequest struct {
	Domain string `json:"domain"`
}

func (s *server) handleSettingsPlatformDomainUpdate(w http.ResponseWriter, r *http.Request) {
	var in platformDomainUpdateRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_json"})
		return
	}
	next := strings.ToLower(strings.TrimSpace(in.Domain))
	if err := dnsops.ValidateDomainName(next); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_platform_domain"})
		return
	}
	state, err := s.store.GetOnboardingState(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "onboarding_state_failed"})
		return
	}
	current := strings.ToLower(strings.TrimSpace(state.PlatformDomain))
	if !state.BootstrapComplete || current == "" {
		writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "platform_domain_not_configured"})
		return
	}
	if current == next {
		writeJSON(w, http.StatusOK, map[string]any{"status": "unchanged", "platform_domain": current})
		return
	}
	// Serialize the database transition, Caddy replacement, route sync, and any
	// rollback against public-gateway mutations in this control-plane process.
	s.databaseGatewayDomainMu.Lock()
	defer s.databaseGatewayDomainMu.Unlock()

	if err := s.store.CheckDatabaseGatewayDomainChangeAllowed(r.Context()); errors.Is(err, repository.ErrGatewayHasActiveConnections) {
		writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "database_gateway_has_active_connections"})
		return
	} else if errors.Is(err, repository.ErrGatewayTeardownRequired) {
		writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "database_gateway_teardown_required"})
		return
	} else if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "database_gateway_state_check_failed"})
		return
	}
	expectedIPv4, _, _ := dnsops.ResolveExpectedIPv4(r.Context(), s.cfg)
	if expectedIPv4 == "" {
		writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "expected_public_ipv4_unavailable"})
		return
	}
	timeout := time.Duration(s.cfg.DNSDetectTimeoutMS) * time.Millisecond
	if timeout <= 0 {
		timeout = 2500 * time.Millisecond
	}
	checks := dnsops.CheckRegistrarARecords(r.Context(), platformDNSNames(next), expectedIPv4, timeout)
	apexStatus, wildcardStatus := checks[0].Status, checks[1].Status
	if apexStatus != "ok" || wildcardStatus != "ok" {
		writeJSON(w, http.StatusConflict, map[string]any{
			"status": "error", "error": "platform_dns_not_ready",
			"checks": map[string]string{"apex": apexStatus, "wildcard": wildcardStatus},
		})
		return
	}
	if strings.TrimSpace(s.cfg.CaddyRootConfig) == "" {
		writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "caddy_root_config_required"})
		return
	}
	if err := s.store.UpdatePlatformDomain(r.Context(), current, next); err != nil {
		if errors.Is(err, repository.ErrGatewayHasActiveConnections) || errors.Is(err, repository.ErrGatewayTeardownRequired) {
			code := "database_gateway_teardown_required"
			if errors.Is(err, repository.ErrGatewayHasActiveConnections) {
				code = "database_gateway_has_active_connections"
			}
			writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": code})
			return
		}
		writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "platform_domain_update_failed"})
		return
	}
	rollback := func() {
		if err := s.store.UpdatePlatformDomain(context.Background(), next, current); err != nil {
			s.requestLog(r).Error("rollback platform domain database failed", "error", err)
		}
		if err := caddy.ReplaceManagedConfig(context.Background(), s.cfg.CaddyBin, s.cfg.CaddyControlPlanePath, s.cfg.CaddyRootConfig, caddy.RenderPermanentControlPlaneConfig(current)); err != nil {
			s.requestLog(r).Error("rollback platform domain caddy root failed", "error", err)
		}
		if s.caddyReconciler != nil {
			if _, err := s.caddyReconciler.Reconcile(context.Background()); err != nil {
				s.requestLog(r).Error("rollback platform domain routes failed", "error", err)
			}
		}
	}
	if err := caddy.ReplaceManagedConfig(r.Context(), s.cfg.CaddyBin, s.cfg.CaddyControlPlanePath, s.cfg.CaddyRootConfig, caddy.RenderPermanentControlPlaneConfig(next)); err != nil {
		rollback()
		writeJSON(w, http.StatusBadGateway, map[string]string{"status": "error", "error": "platform_caddy_update_failed"})
		return
	}
	// A platform domain change is rare, operator-initiated, and has real DNS
	// and certificate consequences, so it keeps a synchronous check-then-
	// rollback -- unlike ordinary domain CRUD (ADR-0002 §6.1), which no
	// longer rolls back a database write over a Caddy hiccup.
	if s.caddyReconciler != nil {
		if _, err := s.caddyReconciler.Reconcile(r.Context()); err != nil {
			rollback()
			writeJSON(w, http.StatusBadGateway, map[string]string{"status": "error", "error": "platform_routes_update_failed"})
			return
		}
	}
	_ = s.store.RecordPlatformEvent(r.Context(), repository.PlatformEventInput{EventType: "configuration", Status: "updated", Actor: "operator", Message: "Platform domain changed", Detail: current + " -> " + next})
	writeJSON(w, http.StatusOK, map[string]any{"status": "updated", "platform_domain": next})
}

func dirSizeBytes(root string) (int64, error) {
	root = strings.TrimSpace(root)
	if root == "" {
		return 0, fmt.Errorf("empty path")
	}
	var total int64
	err := filepath.Walk(root, func(_ string, info os.FileInfo, err error) error {
		if err != nil {
			if os.IsNotExist(err) {
				return nil
			}
			return nil
		}
		if info != nil && !info.IsDir() {
			total += info.Size()
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	return total, nil
}

func (s *server) handleSettingsActionCaddyValidate(w http.ResponseWriter, r *http.Request) {
	root := strings.TrimSpace(s.cfg.CaddyRootConfig)
	if root == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{
			"status":  "error",
			"error":   "caddy_root_config_not_set",
			"message": "Set " + config.CaddyRootConfigEnv + " to your root Caddyfile path.",
		})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
	defer cancel()
	t0 := time.Now()
	stdout, stderr, err := caddy.ValidateRootCapture(ctx, s.cfg.CaddyBin, root)
	ms := time.Since(t0).Milliseconds()
	ok := err == nil
	resp := map[string]any{
		"ok":      ok,
		"stdout":  strings.TrimSpace(stdout),
		"stderr":  strings.TrimSpace(stderr),
		"took_ms": ms,
		"root":    root,
	}
	if err != nil {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{
			"status": "error", "error": "caddy_validation_failed", "message": strings.TrimSpace(stderr),
			"stdout": strings.TrimSpace(stdout), "stderr": strings.TrimSpace(stderr), "took_ms": ms, "root": root,
		})
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *server) handleSettingsActionCaddySync(w http.ResponseWriter, r *http.Request) {
	root := strings.TrimSpace(s.cfg.CaddyRootConfig)
	if root == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{
			"status": "error",
			"error":  "caddy_root_config_not_set",
		})
		return
	}
	if s.caddyReconciler == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "error", "error": "caddy_reconciler_unavailable"})
		return
	}
	t0 := time.Now()
	result, err := s.caddyReconciler.ForceReconcile(r.Context())
	if err != nil {
		publicCode := publicAPIError(err, "caddy_sync_failed")
		s.requestLog(r).Warn("settings caddy sync failed", "error", err, "duration_ms", time.Since(t0).Milliseconds())
		writeJSON(w, http.StatusBadGateway, map[string]any{
			"status": "error", "error": publicCode, "message": "Caddy routes were not synchronized.",
			"duration_ms": time.Since(t0).Milliseconds(),
		})
		return
	}
	_ = s.store.RecordPlatformEvent(r.Context(), repository.PlatformEventInput{EventType: "configuration", Status: "updated", Actor: "operator", Message: "Caddy routes synchronized"})
	s.requestLog(r).Info("settings caddy sync complete", "duration_ms", time.Since(t0).Milliseconds(), "routes", result.Routes, "skipped", result.Skipped)
	writeJSON(w, http.StatusOK, map[string]any{
		"status": "ok", "routes": result.Routes, "skipped": result.Skipped,
		"duration_ms": time.Since(t0).Milliseconds(),
	})
}

func (s *server) handleSettingsActionRefreshStatus(w http.ResponseWriter, r *http.Request) {
	resp := sysstatus.Gather(r.Context(), s.cfg)
	writeJSON(w, http.StatusOK, resp)
}

func (s *server) handleSettingsActionDetectPublicIPv4(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	ip, src, warn := dnsops.ResolveExpectedIPv4(ctx, s.cfg)
	writeJSON(w, http.StatusOK, map[string]any{
		"ipv4":    ip,
		"source":  src,
		"warning": warn,
	})
}
