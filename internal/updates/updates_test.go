package updates

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCheckFindsOnlyNewerReleases(t *testing.T) {
	for _, tc := range []struct{ current, latest, want string }{
		{"0.9.8", "v0.9.9", "v0.9.9"},
		{"0.9.8", "v0.10.0", "v0.10.0"}, // not compared as text
		{"0.9.8", "v1.0.0", "v1.0.0"},
		{"0.9.8", "v0.9.8", ""},
		{"0.10.0", "v0.9.9", ""},
		{"1.0.0", "v0.9.9", ""},
	} {
		c := checker(t, tc.current, func(w http.ResponseWriter, _ *http.Request) {
			_, _ = io.WriteString(w, `{"tag_name":"`+tc.latest+`"}`)
		})
		if err := c.check(context.Background()); err != nil {
			t.Fatalf("%s -> %s: %v", tc.current, tc.latest, err)
		}
		got := ""
		if newer := c.Newer(); newer != nil {
			got = newer.Version
			if newer.URL != notesURL+tc.latest {
				t.Errorf("URL = %q", newer.URL)
			}
		}
		if got != tc.want {
			t.Errorf("%s -> %s: got %q, want %q", tc.current, tc.latest, got, tc.want)
		}
	}
}

// GitHub limits how often one address may ask. A refusal must not hide a
// release that is already known.
func TestCheckKeepsTheLastAnswerAfterAFailure(t *testing.T) {
	answer := `{"tag_name":"v0.9.9"}`
	status := http.StatusOK
	c := checker(t, "0.9.8", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(status)
		_, _ = io.WriteString(w, answer)
	})
	if err := c.check(context.Background()); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []struct {
		status int
		answer string
	}{{http.StatusForbidden, "{}"}, {http.StatusOK, "not json"}, {http.StatusOK, `{"tag_name":"v1.0.0-rc1"}`}} {
		status, answer = bad.status, bad.answer
		if err := c.check(context.Background()); err == nil {
			t.Errorf("no error for %d %s", bad.status, bad.answer)
		}
		if newer := c.Newer(); newer == nil || newer.Version != "v0.9.9" {
			t.Errorf("after %d %s: got %+v", bad.status, bad.answer, newer)
		}
	}
}

func checker(t *testing.T, current string, handle http.HandlerFunc) *Checker {
	t.Helper()
	server := httptest.NewServer(handle)
	t.Cleanup(server.Close)
	c := New(slog.New(slog.NewTextHandler(io.Discard, nil)), current)
	c.url = server.URL
	return c
}
