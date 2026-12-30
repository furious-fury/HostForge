package main

import (
	"context"
	"net/http"

	"github.com/furious-fury/HostForge/internal/repository"
)

// handleCleanup serves /api/settings/cleanup. GET tells how the last cleanup
// went and if one runs now. POST starts one, and does not wait for its end.
func (s *server) handleCleanup(w http.ResponseWriter, r *http.Request) {
	status := http.StatusOK
	switch r.Method {
	case http.MethodGet:
	case http.MethodPost:
		if !s.cleaner.RunNow(context.WithoutCancel(r.Context())) {
			writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "cleanup_running"})
			return
		}
		status = http.StatusAccepted
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
		return
	}
	// Ask in this order: a cleanup that ends in between then shows its result at
	// the next request, and not an old one as final.
	running := s.cleaner.Running()
	last, err := s.store.LastCleanup(r.Context())
	if err != nil {
		s.requestLog(r).Error("read last cleanup failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "cleanup_read_failed"})
		return
	}
	writeJSON(w, status, map[string]any{"running": running, "last": lastCleanup(last)})
}

func lastCleanup(last repository.CleanupResult) any {
	if last.FinishedAt.IsZero() {
		return nil
	}
	if last.Failed == nil {
		last.Failed = []string{}
	}
	return last
}
