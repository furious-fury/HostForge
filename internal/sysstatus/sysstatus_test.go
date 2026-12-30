package sysstatus

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/config"
)

const fakeCaddyConfig = "HOSTFORGE_TEST_CADDY_CONFIG"

// The test program is also its own Caddy: "adapt" prints the config from the
// environment, and "validate" passes.
func TestMain(m *testing.M) {
	if adapted, ok := os.LookupEnv(fakeCaddyConfig); ok {
		if len(os.Args) > 1 && os.Args[1] == "adapt" {
			if adapted == "fails" {
				os.Exit(1)
			}
			fmt.Print(adapted)
		}
		os.Exit(0)
	}
	os.Exit(m.Run())
}

// A new server has nothing to serve, so Caddy opens no web port. That is not a
// fault, but a Caddy that is stopped or has lost its sites is one.
func TestCheckCaddyWithClosedPorts(t *testing.T) {
	const noSites = "{}"
	const oneSite = `{"apps":{"http":{"servers":{"srv0":{"listen":[":443"]}}}}}`
	tests := []struct {
		name      string
		adapted   string
		running   bool
		portsOpen bool
		want      string
	}{
		{"running without an address", noSites, true, false, "READY"},
		{"stopped without an address", noSites, false, false, "WARNING"},
		{"running, but its site is not served", oneSite, true, false, "WARNING"},
		{"stopped with a site", oneSite, false, false, "WARNING"},
		{"config cannot be read", "fails", true, false, "WARNING"},
		{"serving", oneSite, true, true, "READY"},
	}
	original := webPortsOpen
	t.Cleanup(func() { webPortsOpen = original })
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			admin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, "null") }))
			defer admin.Close()
			if !tt.running {
				admin.Close()
			}
			webPortsOpen = func(context.Context) bool { return tt.portsOpen }
			t.Setenv(fakeCaddyConfig, tt.adapted)

			row := checkCaddy(context.Background(), &config.Config{CaddyRootConfig: "Caddyfile", CaddyBin: os.Args[0], CaddyAdminURL: admin.URL})
			if row.Status != tt.want {
				t.Fatalf("status = %s (%s), want %s", row.Status, row.Detail, tt.want)
			}
		})
	}
}

// A browser cancels its request when the user reloads or leaves the page. The
// next reader must not get that as a failed check.
func TestGatherCachedKeepsResultWhenCallerCancels(t *testing.T) {
	gatherCacheMu.Lock()
	gatherCache.expires = time.Time{}
	gatherCacheMu.Unlock()

	probed := make(chan struct{}, 2)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		probed <- struct{}{}
		// Stay busy long enough for a cancelled caller to end the probe.
		select {
		case <-r.Context().Done():
		case <-time.After(300 * time.Millisecond):
		}
		w.WriteHeader(http.StatusMethodNotAllowed)
	}))
	defer srv.Close()
	cfg := &config.Config{ListenAddr: strings.TrimPrefix(srv.URL, "http://")}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() {
		defer close(done)
		GatherCached(ctx, cfg)
	}()
	select {
	case <-probed:
	case <-time.After(5 * time.Second):
		t.Fatal("the webhook route was not probed")
	}
	cancel()
	<-done

	for _, row := range GatherCached(context.Background(), cfg).Checks {
		if row.ID == "webhooks" && row.Status != "READY" {
			t.Fatalf("webhook check after a cancelled request = %s (%s), want READY", row.Status, row.ErrorCode)
		}
	}
	if len(probed) != 0 {
		t.Fatal("the second call probed again, so it did not use the cache")
	}
}
