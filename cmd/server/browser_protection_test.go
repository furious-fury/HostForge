package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gorilla/websocket"
)

func TestProtectBrowser_RefusesChangesFromOtherSites(t *testing.T) {
	handler := newAPITestServer(t).protectBrowser(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	const dashboard = "hostforge.example.com"
	for name, test := range map[string]struct {
		method, origin, site string
		want                 int
	}{
		"the dashboard":                       {"POST", "https://" + dashboard, "same-origin", 204},
		"the dashboard in an old browser":     {"POST", "https://" + dashboard, "", 204},
		"GitHub or an API client":             {"POST", "", "", 204},
		"an app on the same domain":           {"POST", "https://shop.example.com", "same-site", 403},
		"an app on the domain, old browser":   {"POST", "https://shop.example.com", "", 403},
		"another port of the same name":       {"POST", "https://" + dashboard + ":8443", "", 403},
		"any other site":                      {"DELETE", "https://evil.example.net", "cross-site", 403},
		"a sandboxed frame":                   {"POST", "null", "", 403},
		"a link to the dashboard, to look at": {"GET", "", "cross-site", 204},
	} {
		t.Run(name, func(t *testing.T) {
			r := httptest.NewRequest(test.method, "https://"+dashboard+"/api/applications", strings.NewReader("{}"))
			// A page can send this type without asking the server first.
			r.Header.Set("Content-Type", "text/plain")
			if test.origin != "" {
				r.Header.Set("Origin", test.origin)
			}
			if test.site != "" {
				r.Header.Set("Sec-Fetch-Site", test.site)
			}
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, r)
			if w.Code != test.want {
				t.Fatalf("got %d, want %d", w.Code, test.want)
			}
			if test.want == 403 && !strings.Contains(w.Body.String(), "cross_origin_request") {
				t.Fatalf("body %q", w.Body)
			}
		})
	}
}

func TestProtectBrowser_Headers(t *testing.T) {
	handler := newAPITestServer(t).protectBrowser(http.NotFoundHandler())
	for name, test := range map[string]struct {
		host, proto string
		alwaysHTTPS bool
	}{
		"own domain":           {"hostforge.example.com", "https", true},
		"own domain and port":  {"hostforge.example.com:8443", "https", true},
		"own domain over HTTP": {"hostforge.example.com", "", false},
		"IP address":           {"203.0.113.4", "https", false},
		"IPv6 address":         {"[2001:db8::1]:443", "https", false},
		"free address":         {"hostforge.203-0-113-4.sslip.io", "https", false},
		"this computer":        {"localhost:8080", "", false},
	} {
		t.Run(name, func(t *testing.T) {
			r := httptest.NewRequest("GET", "/", nil)
			r.Host = test.host
			r.Header.Set("X-Forwarded-Proto", test.proto)
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, r)
			policy := w.Header().Get("Content-Security-Policy")
			// The setup needs the last two: it asks a new address if it
			// answers, and sends a form to GitHub.
			for _, part := range []string{"frame-ancestors 'none'", "script-src 'self';", "connect-src 'self' https:;", "form-action 'self' https://github.com;"} {
				if !strings.Contains(policy, part) {
					t.Errorf("%q is not in the policy %q", part, policy)
				}
			}
			if w.Header().Get("X-Frame-Options") != "DENY" || w.Header().Get("X-Content-Type-Options") != "nosniff" {
				t.Errorf("headers %v", w.Header())
			}
			if got := w.Header().Get("Strict-Transport-Security") != ""; got != test.alwaysHTTPS {
				t.Errorf("always HTTPS: got %v", got)
			}
		})
	}
}

// Apps get names under the platform domain. A page of an app must not read the
// live log with the session of the dashboard.
func TestDeploymentLogWebSocketRefusesOtherSites(t *testing.T) {
	s, httpServer := newDeploymentLogTestEndpoint(t)
	s.cfg.PlatformDomainBase = "apps.example.com"
	deployment, _, _ := createStreamingDeployment(t, s, "hello\n")
	for origin, allowed := range map[string]bool{
		httpServer.URL:                  true,
		"":                              true, // not a browser
		"https://shop.apps.example.com": false,
		"http://localhost:5173":         false,
		"https://evil.example.net":      false,
	} {
		header := http.Header{"Authorization": {"Bearer " + s.cfg.APIToken}}
		if origin != "" {
			header.Set("Origin", origin)
		}
		conn, response, err := websocket.DefaultDialer.Dial(deploymentLogWebSocketURL(httpServer.URL, deployment.ID, "source=build&format=json"), header)
		if conn != nil {
			_ = conn.Close()
		}
		if (err == nil) != allowed {
			t.Errorf("origin %q: got %v", origin, err)
		} else if !allowed && response.StatusCode != http.StatusForbidden {
			t.Errorf("origin %q: got status %d", origin, response.StatusCode)
		}
	}
}
