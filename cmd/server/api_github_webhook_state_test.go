package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	githubapp "github.com/furious-fury/HostForge/internal/github/app"
)

func TestGitHubWebhookState(t *testing.T) {
	s := newAPITestServer(t)
	get := func(url string) map[string]any {
		recorder := httptest.NewRecorder()
		s.handleGitHubAppRoutes(recorder, httptest.NewRequest(http.MethodGet, url, nil))
		if recorder.Code != http.StatusOK {
			t.Fatalf("status=%d body=%s", recorder.Code, recorder.Body)
		}
		return decodeResponse(t, recorder)
	}
	if got := get("http://localhost:8080/api/github/webhook"); got["state"] != "local" {
		t.Fatalf("on localhost=%v", got)
	}
	if got := get("https://forge.example.com/api/github/webhook"); got["state"] != "unknown" {
		t.Fatalf("without an App=%v", got)
	}
	if err := s.store.RecordWebhook(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := get("https://forge.example.com/api/github/webhook"); got["state"] != "reached" || got["received_at"] == "" {
		t.Fatalf("after a webhook=%v", got)
	}
}

func TestWebhookStateFromDeliveries(t *testing.T) {
	moved := time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)
	delivery := func(minutes int, event string, code int, status string) githubapp.HookDelivery {
		return githubapp.HookDelivery{DeliveredAt: moved.Add(time.Duration(minutes) * time.Minute), Event: event, StatusCode: code, Status: status}
	}
	for _, test := range []struct {
		name          string
		deliveries    []githubapp.HookDelivery
		state, reason string
	}{
		{"nothing sent", nil, "unknown", ""},
		{"only the ping", []githubapp.HookDelivery{delivery(1, "ping", 401, "Invalid HTTP Response: 401")}, "unknown", ""},
		{"before the address changed", []githubapp.HookDelivery{delivery(-5, "push", 200, "OK")}, "unknown", ""},
		{"the newest one counts", []githubapp.HookDelivery{delivery(9, "push", 200, "OK"), delivery(3, "push", 0, "timed out")}, "reached", ""},
		{"no way in", []githubapp.HookDelivery{delivery(3, "installation", 0, "failed to connect to host")}, "failed", "failed to connect to host"},
	} {
		if state, reason := webhookStateFrom(test.deliveries, moved); state != test.state || reason != test.reason {
			t.Errorf("%s: got %q %q", test.name, state, reason)
		}
	}
}
