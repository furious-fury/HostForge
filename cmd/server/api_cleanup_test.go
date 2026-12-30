package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/dockertest"
	"github.com/furious-fury/HostForge/internal/services"
)

func TestCleanupStartsOnceAndTellsHowItWent(t *testing.T) {
	s := newAPITestServer(t)
	s.cfg.DataDir = t.TempDir()
	wait := make(chan struct{})
	s.cleaner = services.NewCleaner(s.log, s.cfg, s.store, dockertest.NewClient(t, func(request *http.Request) (*http.Response, error) {
		<-wait
		return dockertest.Response(request, http.StatusInternalServerError, `{"message":"Docker is off"}`), nil
	}))
	call := func(method string, code int) string {
		t.Helper()
		recorder := httptest.NewRecorder()
		s.handleSettingsRoutes(recorder, httptest.NewRequest(method, "/api/settings/cleanup", nil))
		if recorder.Code != code {
			t.Fatalf("%s code=%d body=%s", method, recorder.Code, recorder.Body)
		}
		return recorder.Body.String()
	}
	if got := call(http.MethodGet, http.StatusOK); !strings.Contains(got, `"last":null`) || !strings.Contains(got, `"running":false`) {
		t.Fatalf("before the first: %s", got)
	}
	if got := call(http.MethodPost, http.StatusAccepted); !strings.Contains(got, `"running":true`) {
		t.Fatalf("started: %s", got)
	}
	if got := call(http.MethodPost, http.StatusConflict); !strings.Contains(got, "cleanup_running") {
		t.Fatalf("second: %s", got)
	}
	close(wait)
	for deadline := time.Now().Add(20 * time.Second); s.cleaner.Running(); time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("the cleanup does not end")
		}
	}
	if got := call(http.MethodGet, http.StatusOK); !strings.Contains(got, `"failed":["images","build_cache"]`) {
		t.Fatalf("after: %s", got)
	}
}
