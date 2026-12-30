package main

import "net/http"

// handleDatabases lists every database, so that a page needs one request
// instead of one for each project, database and backup.
func (s *server) handleDatabases(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
		return
	}
	databases, err := s.store.ListDatabases(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "list_databases_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"databases": databases})
}
