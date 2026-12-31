package main

import (
	"net"
	"net/http"
	"strings"

	"github.com/furious-fury/HostForge/internal/models"
)

// contentPolicy lets the dashboard use only its own files. Three parts are wider:
// the scroll lock of the dialogs adds a style element, the setup asks the new
// address of the dashboard if it answers, and it sends a form to GitHub.
const contentPolicy = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; " +
	"connect-src 'self' https:; form-action 'self' https://github.com; base-uri 'none'; frame-ancestors 'none'"

// protectBrowser keeps other sites away from the dashboard of somebody who is
// signed in. The apps on this server can share its domain, and to a browser they
// are the same site then, so the session cookie alone does not stop them.
func (s *server) protectBrowser(next http.Handler) http.Handler {
	// It refuses only what a browser sends from another address. GitHub and API
	// clients are no browsers.
	sameAddress := http.NewCrossOriginProtection()
	sameAddress.SetDenyHandler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.log.Warn("request from another site refused", "method", r.Method, "path", r.URL.Path, "origin", r.Header.Get("Origin"), "remote_ip", requestIP(r))
		writeJSON(w, http.StatusForbidden, map[string]string{"status": "error", "error": "cross_origin_request"})
	}))
	checked := sameAddress.Handler(next)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		header := w.Header()
		header.Set("Content-Security-Policy", contentPolicy)
		header.Set("X-Frame-Options", "DENY")
		header.Set("X-Content-Type-Options", "nosniff")
		if alwaysHTTPS(r) {
			header.Set("Strict-Transport-Security", "max-age=31536000")
		}
		checked.ServeHTTP(w, r)
	})
}

// alwaysHTTPS reports whether the browser may refuse this address without a good
// certificate from now on. An IP address never has one, and the one of an
// sslip.io name can be late.
func alwaysHTTPS(r *http.Request) bool {
	host := r.Host
	if name, _, err := net.SplitHostPort(host); err == nil {
		host = name
	}
	return requestIsHTTPS(r) && net.ParseIP(strings.Trim(host, "[]")) == nil && !models.IsSslipDomain(host)
}
