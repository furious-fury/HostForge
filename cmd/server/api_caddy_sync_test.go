package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	reconcilecaddy "github.com/furious-fury/HostForge/internal/reconcile/caddy"
)

// The background pass skips routes that did not change. An operator presses
// "Sync routes" because something is wrong, so it must always write them.
func TestCaddySyncRepairsAnEditedRouteFile(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("test uses a POSIX shell stub for the caddy binary")
	}
	s := newAPITestServer(t)
	dir := t.TempDir()
	calls := filepath.Join(dir, "calls.log")
	s.cfg.CaddyBin = filepath.Join(dir, "caddy")
	s.cfg.CaddyRootConfig = filepath.Join(dir, "Caddyfile")
	s.cfg.CaddyGeneratedPath = filepath.Join(dir, "hostforge.caddy")
	if err := os.WriteFile(s.cfg.CaddyBin, []byte("#!/bin/sh\necho \"$1\" >> '"+calls+"'\n"), 0o750); err != nil {
		t.Fatal(err)
	}
	s.caddyReconciler = reconcilecaddy.New(s.log, s.cfg, s.store)
	sync := func() {
		t.Helper()
		recorder := httptest.NewRecorder()
		s.handleSettingsRoutes(recorder, httptest.NewRequest(http.MethodPost, "/api/settings/actions/caddy-sync", nil))
		if recorder.Code != http.StatusOK {
			t.Fatalf("status=%d body=%s", recorder.Code, recorder.Body.String())
		}
	}
	read := func(path string) string {
		t.Helper()
		content, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		return string(content)
	}

	sync()
	want := read(s.cfg.CaddyGeneratedPath)
	if err := os.WriteFile(s.cfg.CaddyGeneratedPath, []byte("edited by hand"), 0o640); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(calls); err != nil {
		t.Fatal(err)
	}

	sync()
	if got := read(s.cfg.CaddyGeneratedPath); got != want {
		t.Errorf("the route file was not repaired: %q", got)
	}
	if got := read(calls); got != "validate\nreload\n" {
		t.Errorf("caddy did not load the routes again: %q", got)
	}
}
