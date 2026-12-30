package main

import (
	"encoding/json"
	"io"
	"net/http"
	"runtime"

	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/services"
)

const (
	// Docker refuses a smaller limit than 6 MB, and no web app starts in less
	// than this.
	minAppMemoryBytes    = 64 << 20
	minAppCPUMillis      = 100
	minSessionTTLMinutes = 15
	maxSessionTTLMinutes = 90 * 24 * 60
	maxCleanupHours      = 31 * 24
	maxImagesKept        = 1000
	maxBuildLogDays      = 3650
	// A build with less cache than this starts from nothing every time.
	minBuildCacheBytes = 1 << 30
	minAppLogBytes     = 1 << 20
)

// handleServerSettingsUpdate saves the values in the request, and leaves the
// others as they are.
func (s *server) handleServerSettingsUpdate(w http.ResponseWriter, r *http.Request) {
	defer r.Body.Close()
	var change repository.ServerSettingsChange
	decoder := json.NewDecoder(io.LimitReader(r.Body, 4096))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&change); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_json_payload"})
		return
	}
	if fields := serverSettingsProblems(change, runtime.NumCPU()); len(fields) > 0 {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{"status": "error", "error": "invalid_server_settings", "fields": fields})
		return
	}
	if err := s.store.SaveServerSettings(r.Context(), change); err != nil {
		s.requestLog(r).Error("save server settings failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "server_settings_save_failed"})
		return
	}
	settings, err := services.ServerSettings(r.Context(), s.store, s.cfg)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "server_settings_read_failed"})
		return
	}
	if s.deployRuntime != nil {
		s.deployRuntime.SetConcurrency(settings.DeployConcurrency)
	}
	_ = s.store.RecordPlatformEvent(r.Context(), repository.PlatformEventInput{EventType: "configuration", Status: "success", Actor: "operator", Message: "Server settings updated"})
	writeJSON(w, http.StatusOK, settings)
}

// serverSettingsProblems names every value that is out of range. A CPU limit
// above the cores of the server makes Docker refuse every new container.
func serverSettingsProblems(change repository.ServerSettingsChange, cores int) map[string]string {
	fields := map[string]string{}
	if value := change.AppMemoryBytes; value != nil && *value != 0 && *value < minAppMemoryBytes {
		fields["app_memory_bytes"] = "too_low"
	}
	if value := change.AppCPUMillis; value != nil && *value != 0 {
		if *value < minAppCPUMillis {
			fields["app_cpu_millis"] = "too_low"
		} else if *value > cores*1000 {
			fields["app_cpu_millis"] = "above_server_cores"
		}
	}
	if value := change.DeployConcurrency; value != nil && (*value < 1 || *value > config.MaxDeployConcurrency) {
		fields["deploy_concurrency"] = "out_of_range"
	}
	if value := change.SessionTTLMinutes; value != nil && (*value < minSessionTTLMinutes || *value > maxSessionTTLMinutes) {
		fields["session_ttl_minutes"] = "out_of_range"
	}
	if value := change.CleanupHours; value != nil && (*value < 0 || *value > maxCleanupHours) {
		fields["cleanup_hours"] = "out_of_range"
	}
	if value := change.ImagesKept; value != nil && (*value < 1 || *value > maxImagesKept) {
		fields["images_kept"] = "out_of_range"
	}
	if value := change.BuildLogDays; value != nil && (*value < 0 || *value > maxBuildLogDays) {
		fields["build_log_days"] = "out_of_range"
	}
	if value := change.BuildCacheBytes; value != nil && *value < minBuildCacheBytes {
		fields["build_cache_bytes"] = "too_low"
	}
	if value := change.AppLogBytes; value != nil && *value != 0 && *value < minAppLogBytes {
		fields["app_log_bytes"] = "too_low"
	}
	return fields
}
