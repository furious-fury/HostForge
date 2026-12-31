package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Somebody who is not signed in must not fill the list of requests, or push out
// the ones of the owner.
func TestRequestListKeepsOnlyKnownCallers(t *testing.T) {
	s := newAPITestServer(t)
	s.cfg.APIToken, s.cfg.WebhookBasePath = "correct-token", "/hooks/github"
	answer := func(status int) http.HandlerFunc {
		return func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(status) }
	}
	for name, test := range map[string]struct {
		method, path, token string
		handler             http.HandlerFunc
		kept                bool
	}{
		"dashboard without sign-in":      {http.MethodGet, "/api/projects", "", s.requireManagementAuth(answer(200)), false},
		"dashboard":                      {http.MethodGet, "/api/projects", "correct-token", s.requireManagementAuth(answer(200)), true},
		"dashboard, page does not exist": {http.MethodGet, "/api/projects", "correct-token", s.requireManagementAuth(answer(404)), true},
		"version":                        {http.MethodGet, "/api/version", "", answer(200), false},
		"sign-in methods":                {http.MethodGet, "/auth/methods", "", answer(200), false},
		"wrong password":                 {http.MethodPost, "/auth/session", "", answer(401), false},
		"sign-in":                        {http.MethodPost, "/auth/session", "", answer(200), true},
		"webhook with a wrong signature": {http.MethodPost, "/hooks/github", "", answer(401), false},
		"webhook":                        {http.MethodPost, "/hooks/github", "", answer(200), true},
		"webhook that HostForge failed":  {http.MethodPost, "/hooks/github", "", answer(500), true},
		"health check of the webhook":    {http.MethodGet, "/hooks/github", "", answer(405), false},
	} {
		t.Run(name, func(t *testing.T) {
			request := httptest.NewRequest(test.method, test.path, nil)
			request.Header.Set("X-Request-ID", name)
			if test.token != "" {
				request.Header.Set("Authorization", "Bearer "+test.token)
			}
			s.withRequestContext(test.handler)(httptest.NewRecorder(), request)
			rows, err := s.store.ListRecentHTTPRequests(t.Context(), 100)
			if err != nil {
				t.Fatal(err)
			}
			kept := false
			for _, row := range rows {
				kept = kept || row.RequestID == name
			}
			if kept != test.kept {
				t.Fatalf("kept=%v want=%v", kept, test.kept)
			}
		})
	}
}

func TestRequestListCutsLongTexts(t *testing.T) {
	s := newAPITestServer(t)
	request := httptest.NewRequest(http.MethodPost, "/auth/"+strings.Repeat("p", 100_000), nil)
	request.Method = strings.Repeat("M", 100_000)
	request.URL.Path = "/api/" + strings.Repeat("p", 100_000)
	request.Header.Set("X-Request-ID", strings.Repeat("i", 100_000))
	s.withRequestContext(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(200) })(httptest.NewRecorder(), request)
	rows, err := s.store.ListRecentHTTPRequests(t.Context(), 100)
	if err != nil || len(rows) != 1 {
		t.Fatalf("rows=%d err=%v", len(rows), err)
	}
	if size := len(rows[0].RequestID) + len(rows[0].Path) + len(rows[0].Method); size > 1000 {
		t.Fatalf("one request takes %d bytes", size)
	}
}
