package main

import (
	"net/http"
	"time"

	githubapp "github.com/furious-fury/HostForge/internal/github/app"
)

// handleGitHubWebhookState serves GET /api/github/webhook: whether GitHub can
// reach this server, so that the UI never promises a deploy on push that
// cannot happen.
func (s *server) handleGitHubWebhookState(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
		return
	}
	state, err := s.store.GetOnboardingState(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "onboarding_state_failed"})
		return
	}
	answer := func(result, reason string) {
		writeJSON(w, http.StatusOK, map[string]string{"state": result, "reason": reason, "received_at": formatTime(state.WebhookReceivedAt)})
	}
	if !state.WebhookReceivedAt.IsZero() {
		answer("reached", "")
		return
	}
	// The App of a developer's computer has no webhook at all.
	host, _ := dashboardAddress(s.cfg, state)
	if host == "" && !isPublicWebhookURL(inferBaseURL(r)) {
		answer("local", "")
		return
	}
	client, err := s.loadAppClient(r.Context())
	if err != nil {
		s.requestLog(r).Warn("load github app for webhook state failed", "error", err)
	}
	if client == nil {
		answer("unknown", "")
		return
	}
	deliveries, err := client.ListHookDeliveries(r.Context())
	if err != nil {
		s.requestLog(r).Warn("list github webhook deliveries failed", "error", err)
		answer("unknown", "")
		return
	}
	answer(webhookStateFrom(deliveries, state.AddressChangedAt))
}

// webhookStateFrom reads the newest webhook that GitHub sent since the address
// last changed. The ping that comes with a new App does not count: it arrives
// before HostForge knows the secret of the App, so HostForge refuses it.
func webhookStateFrom(deliveries []githubapp.HookDelivery, since time.Time) (state, reason string) {
	for _, delivery := range deliveries {
		if delivery.Event == "ping" || delivery.DeliveredAt.Before(since) {
			continue
		}
		if delivery.StatusCode >= 200 && delivery.StatusCode < 300 {
			return "reached", ""
		}
		return "failed", delivery.Status
	}
	return "unknown", ""
}
