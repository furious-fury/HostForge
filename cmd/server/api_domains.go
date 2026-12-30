package main

import "net/http"

// handleDomains lists every domain, so that a page needs one request instead
// of one for each project and environment.
func (s *server) handleDomains(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
		return
	}
	domains, err := s.store.ListDomains(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "list_domains_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"domains": domains})
}
