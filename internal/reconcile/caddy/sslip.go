package caddy

import (
	"context"
	"crypto/tls"
	"errors"
	"net"
	"strconv"
	"time"

	caddyruntime "github.com/furious-fury/HostForge/internal/caddy"
	"github.com/furious-fury/HostForge/internal/models"
)

// routeFor builds a domain's route. An sslip.io address may wait a long time
// for its certificate, because everyone using that service shares one rate
// limit. Such an address is served over plain HTTP until HTTPS works, instead
// of being unreachable (ADR-0002 §22.3).
func (r *Reconciler) routeFor(ctx context.Context, dr models.DomainRoute) caddyruntime.Route {
	route := caddyruntime.Route{Domain: dr.DomainName, HostPort: dr.HostPort}
	if models.IsLocalDomain(dr.DomainName) {
		// Caddy signs these itself, and browsers warn about that.
		route.PlainHTTP = !r.httpBlocked
		return route
	}
	if !models.IsSslipDomain(dr.DomainName) {
		return route
	}
	status := dr.SSLStatus
	if ready, known := r.servesHTTPS(ctx, dr.DomainName); known {
		status = models.SSLStatusPending
		if ready {
			status = models.SSLStatusActive
		}
	}
	if status != dr.SSLStatus {
		if err := r.store.UpdateDomainSSLStatus(ctx, dr.ID, status); err != nil {
			r.log.Warn("failed to record certificate status", "domain", dr.DomainName, "error", err)
		}
	}
	route.PlainHTTP = status != models.SSLStatusActive && !r.httpBlocked
	route.RedirectHTTP = !r.httpBlocked
	return route
}

// servesHTTPS asks the local Caddy for domain and checks the certificate the
// way a browser does. Reading Caddy's certificate files would not do: Caddy
// creates them private to its own user. known is false when nothing answered,
// which says nothing about the certificate.
func (r *Reconciler) servesHTTPS(ctx context.Context, domain string) (ready, known bool) {
	port := r.cfg.BootstrapHTTPSPort
	if port <= 0 {
		port = 443
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	dialer := &tls.Dialer{Config: &tls.Config{ServerName: domain}}
	connection, err := dialer.DialContext(ctx, "tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
	if err == nil {
		_ = connection.Close()
		return true, true
	}
	var network net.Error
	var operation *net.OpError
	if errors.As(err, &network) && network.Timeout() || errors.As(err, &operation) && operation.Op == "dial" {
		return false, false
	}
	return false, true
}

// dropHTTP turns every candidate into an HTTPS-only route and reports whether
// any of them was not one already.
func dropHTTP(candidates []reconcileCandidate) bool {
	dropped := false
	for i := range candidates {
		route := &candidates[i].route
		dropped = dropped || route.PlainHTTP || route.RedirectHTTP
		route.PlainHTTP, route.RedirectHTTP = false, false
	}
	return dropped
}
