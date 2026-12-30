package main

import (
	"net/http"

	"github.com/furious-fury/HostForge/internal/sysstatus"
	"github.com/furious-fury/HostForge/internal/updates"
)

func (s *server) handleSystemStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
		return
	}
	writeJSON(w, http.StatusOK, struct {
		sysstatus.Response
		Update *updates.Release `json:"update"`
	}{sysstatus.GatherCached(r.Context(), s.cfg), s.updates.Newer()})
}
