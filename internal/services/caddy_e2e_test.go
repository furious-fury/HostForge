//go:build e2e

package services_test

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/models"
	reconcilecaddy "github.com/furious-fury/HostForge/internal/reconcile/caddy"
	"github.com/furious-fury/HostForge/internal/services"
)

const (
	// The admin port must not be Caddy's default: `caddy reload` would then
	// push the test's config into any Caddy already running on this machine.
	// It ends in 2019 because HostForge recognises a stopped Caddy by finding
	// "2019" in the reload error.
	caddyAdminAddress = "127.0.0.1:22019"
	caddyHTTPSAddress = "127.0.0.1:28443"
	caddyHTTPPort     = 28080

	routeTimeout = 40 * time.Second
)

// TestCaddyRoutingEndToEnd checks what a visitor sees: HTTPS requests to a
// domain, through a real Caddy, reach the version that is deployed.
//
// Certificates come from Caddy's local CA, and the client verifies them
// against it. Public issuance needs a reachable server and is not covered.
func TestCaddyRoutingEndToEnd(t *testing.T) {
	h, caddy := newRoutedHarness(t)

	const app, second, broken = "app.e2e.test", "second.e2e.test", "broken.e2e.test:notaport"

	appID := h.addDomain(app)
	h.commitVersion("v1")
	h.deploy()
	caddy.waitForVersion(app, "v1")
	h.waitForPublishState(appID, models.PublishStatePublished)

	h.commitVersion("v2")
	h.deploy()
	caddy.waitForVersion(app, "v2")

	// The API rejects a malformed domain before saving it. Writing the row
	// directly stands in for one that got past that check.
	secondID := h.addDomain(second)
	brokenID := h.addDomain(broken)
	caddy.reconciler.Notify()
	h.waitForPublishState(brokenID, models.PublishStateInvalid)
	h.waitForPublishState(secondID, models.PublishStatePublished)
	caddy.waitForVersion(second, "v2")
	caddy.waitForVersion(app, "v2")

	// A deploy must succeed while Caddy is down, and its route must be live
	// once Caddy is back.
	caddy.stop()
	h.commitVersion("v3")
	h.deploy()
	if body, err := caddy.get(app); err == nil {
		t.Fatalf("stopped Caddy still answered %q", body)
	}
	caddy.start()
	caddy.waitForVersion(app, "v3")
	caddy.waitForVersion(second, "v3")
}

// TestCutoverUnderTrafficEndToEnd keeps requests flowing while new versions
// replace old ones. No visitor may see an error, including one whose request
// started on the old version and was still running at the switch.
func TestCutoverUnderTrafficEndToEnd(t *testing.T) {
	h, caddy := newRoutedHarness(t)

	const app = "app.e2e.test"
	h.addDomain(app)
	h.commitVersion("v0")
	previous := h.deploy()
	caddy.waitForVersion(app, "v0")

	traffic := caddy.startTraffic(app+"/", app+"/", app+"/", app+"/?sleep=2s")
	defer traffic.stop()
	for _, version := range []string{"v1", "v2", "v3"} {
		h.commitVersion(version)
		current := h.deploy()
		caddy.waitForVersion(app, version)
		h.assertRetired(previous)
		previous = current
	}

	requests, failures := traffic.stop()
	t.Logf("%d requests during 3 cutovers, %d failed, %d retried after Caddy dropped the connection", requests, len(failures), traffic.dropped)
	if len(failures) > 0 {
		t.Errorf("visitors saw %d errors; first: %s", len(failures), failures[0])
	}
}

// traffic is a set of clients that each repeat one request until stopped.
type traffic struct {
	done     chan struct{}
	stopOnce sync.Once
	clients  sync.WaitGroup

	mu       sync.Mutex
	requests int
	dropped  int
	failures []string
}

// connectionDropped reports whether a request failed without any answer.
// Caddy itself closes a few brand-new connections during every reload, with or
// without HostForge, so traffic retries those once. A container removed too
// early looks different: Caddy answers, with a 502.
func connectionDropped(err error) bool {
	var failure *url.Error
	return errors.As(err, &failure) && !failure.Timeout()
}

func (c *caddyServer) startTraffic(addresses ...string) *traffic {
	run := &traffic{done: make(chan struct{})}
	for _, address := range addresses {
		run.clients.Go(func() {
			for {
				select {
				case <-run.done:
					return
				case <-time.After(5 * time.Millisecond):
				}
				_, err := c.get(address)
				dropped := connectionDropped(err)
				if dropped {
					_, err = c.get(address)
				}
				run.mu.Lock()
				run.requests++
				if dropped {
					run.dropped++
				}
				if err != nil {
					run.failures = append(run.failures, fmt.Sprintf("%s: %v", time.Now().Format("15:04:05.000"), err))
				}
				run.mu.Unlock()
			}
		})
	}
	return run
}

func (r *traffic) stop() (requests int, failures []string) {
	r.stopOnce.Do(func() { close(r.done) })
	r.clients.Wait()
	return r.requests, r.failures
}

type caddyServer struct {
	t          *testing.T
	bin        string
	rootConfig string
	caPath     string
	reconciler *reconcilecaddy.Reconciler
	process    *exec.Cmd
	output     bytes.Buffer
}

func newRoutedHarness(t *testing.T) (*deployHarness, *caddyServer) {
	t.Helper()
	caddy := &caddyServer{t: t}
	h := startDeployHarness(t, func(h *deployHarness) services.RouteNotifier {
		caddy.configure(h)
		caddy.start()
		// The periodic pass is off, so only a deploy's or a domain change's
		// own notification can move a route.
		h.cfg.CaddyReconcileIntervalSeconds = 0
		caddy.reconciler = reconcilecaddy.New(slog.New(slog.NewTextHandler(os.Stdout, nil)), h.cfg, h.store)
		caddy.reconciler.Start(h.ctx)
		return caddy.reconciler
	})
	return h, caddy
}

// configure writes a root Caddyfile shaped like the bootstrapper's: global
// options, then an import of the snippet HostForge manages.
func (c *caddyServer) configure(h *deployHarness) {
	c.t.Helper()
	dir := filepath.Join(filepath.Dir(h.repoDir), "caddy")
	// Keeps certificates and Caddy's saved config out of the user's home,
	// for this process and for every caddy command HostForge runs.
	c.t.Setenv("XDG_DATA_HOME", filepath.Join(dir, "data"))
	c.t.Setenv("XDG_CONFIG_HOME", filepath.Join(dir, "config"))
	c.caPath = filepath.Join(dir, "data", "caddy", "pki", "authorities", "local", "root.crt")

	_, httpsPort, err := net.SplitHostPort(caddyHTTPSAddress)
	if err != nil {
		c.t.Fatal(err)
	}
	c.bin = h.cfg.CaddyBin
	c.rootConfig = filepath.Join(dir, "Caddyfile")
	h.cfg.CaddyRootConfig = c.rootConfig
	h.cfg.CaddyGeneratedPath = filepath.Join(dir, "routes.caddy")

	root := fmt.Sprintf(`{
	admin %s
	http_port %d
	https_port %s
	auto_https disable_redirects
	local_certs
	skip_install_trust
}

import %s
`, caddyAdminAddress, caddyHTTPPort, httpsPort, h.cfg.CaddyGeneratedPath)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		c.t.Fatal(err)
	}
	for path, content := range map[string]string{c.rootConfig: root, h.cfg.CaddyGeneratedPath: ""} {
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			c.t.Fatal(err)
		}
	}
	c.t.Cleanup(func() {
		c.stop()
		if c.t.Failed() {
			c.t.Logf("caddy output:\n%s", c.output.String())
		}
	})
}

func (c *caddyServer) start() {
	c.t.Helper()
	if connection, err := net.Dial("tcp", caddyAdminAddress); err == nil {
		_ = connection.Close()
		c.t.Fatalf("%s is already in use", caddyAdminAddress)
	}
	c.process = exec.Command(c.bin, "run", "--config", c.rootConfig)
	c.process.Stdout, c.process.Stderr = &c.output, &c.output
	if err := c.process.Start(); err != nil {
		c.process = nil
		c.t.Fatalf("start caddy: %v", err)
	}
	eventually(c.t, "caddy admin API", func() error {
		connection, err := net.Dial("tcp", caddyAdminAddress)
		if err == nil {
			_ = connection.Close()
		}
		return err
	})
}

func (c *caddyServer) stop() {
	if c.process == nil {
		return
	}
	_ = c.process.Process.Kill()
	_ = c.process.Wait()
	c.process = nil
}

// get requests https://address the way a browser would, except that it dials
// the local Caddy instead of resolving the name. The certificate must be valid
// for the domain.
func (c *caddyServer) get(address string) (string, error) {
	ca, err := os.ReadFile(c.caPath)
	if err != nil {
		return "", err
	}
	roots := x509.NewCertPool()
	if !roots.AppendCertsFromPEM(ca) {
		return "", fmt.Errorf("no certificate in %s", c.caPath)
	}
	client := &http.Client{
		Timeout: 5 * time.Second,
		Transport: &http.Transport{
			DisableKeepAlives: true,
			TLSClientConfig:   &tls.Config{RootCAs: roots},
			DialContext: func(ctx context.Context, network, _ string) (net.Conn, error) {
				return (&net.Dialer{}).DialContext(ctx, network, caddyHTTPSAddress)
			},
		},
	}
	response, err := client.Get("https://" + address)
	if err != nil {
		return "", err
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		return "", err
	}
	if response.StatusCode != http.StatusOK {
		return "", fmt.Errorf("status %d", response.StatusCode)
	}
	return strings.TrimSpace(string(body)), nil
}

func (c *caddyServer) waitForVersion(domain, version string) {
	c.t.Helper()
	eventually(c.t, fmt.Sprintf("https://%s to serve %s", domain, version), func() error {
		body, err := c.get(domain)
		if err == nil && body != version {
			err = fmt.Errorf("answered %q", body)
		}
		return err
	})
}

func (h *deployHarness) addDomain(name string) string {
	h.t.Helper()
	domain, err := h.store.CreateServiceDomain(h.ctx, h.target.Application.ID, h.target.Environment.ID, h.target.Service.ID, name)
	if err != nil {
		h.t.Fatalf("add domain %s: %v", name, err)
	}
	return domain.ID
}

func (h *deployHarness) waitForPublishState(domainID, want string) {
	h.t.Helper()
	eventually(h.t, "domain to be "+want, func() error {
		domain, err := h.store.GetServiceDomain(h.ctx, h.target.Application.ID, h.target.Environment.ID, domainID)
		if err == nil && domain.PublishState != want {
			err = fmt.Errorf("%s is %s (%s)", domain.DomainName, domain.PublishState, domain.PublishError)
		}
		return err
	})
}

func eventually(t *testing.T, what string, check func() error) {
	t.Helper()
	deadline := time.Now().Add(routeTimeout)
	for {
		err := check()
		if err == nil {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("waited %s for %s: %v", routeTimeout, what, err)
		}
		time.Sleep(50 * time.Millisecond)
	}
}
