package sysstatus

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/config"
)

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
