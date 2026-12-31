package main

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
	platformservices "github.com/furious-fury/HostForge/internal/services"
)

const maxFileBackupDays = 3650

var fileBackupStatus = map[error]int{
	repository.ErrFileBackupNotFound:    http.StatusNotFound,
	repository.ErrEnvironmentNotFound:   http.StatusNotFound,
	repository.ErrFileBackupBusy:        http.StatusConflict,
	repository.ErrFileBackupUnusable:    http.StatusConflict,
	repository.ErrFileBackupNoFiles:     http.StatusConflict,
	repository.ErrFileBackupNoSchedule:  http.StatusConflict,
	repository.ErrFileRestoreJobRuns:    http.StatusConflict,
	repository.ErrFileBackupDestination: http.StatusUnprocessableEntity,
}

func (s *server) writeFileBackupError(w http.ResponseWriter, r *http.Request, err error) {
	for known, status := range fileBackupStatus {
		if errors.Is(err, known) {
			writeJSON(w, status, map[string]string{"status": "error", "error": known.Error()})
			return
		}
	}
	s.requestLog(r).Error("file backup request failed", "error", err)
	writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": platformservices.PublicCode(err)})
}

// handleFileBackups serves /api/file-backups and /api/file-backups/:id.
func (s *server) handleFileBackups(w http.ResponseWriter, r *http.Request) {
	id, action, _ := strings.Cut(strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/file-backups"), "/"), "/")
	switch {
	case r.Method == http.MethodGet && id == "":
		s.handleFileBackupList(w, r)
	case r.Method == http.MethodGet && action == "download":
		s.handleFileBackupDownload(w, r, id)
	case r.Method == http.MethodPost && action == "restore":
		s.handleFileBackupRestore(w, r, id)
	case r.Method == http.MethodDelete && id != "" && action == "":
		backup, err := s.fileBackups.Delete(r.Context(), id)
		if err != nil {
			s.writeFileBackupError(w, r, err)
			return
		}
		s.recordFileBackupEvent(r, backup, platformservices.FileBackupEvent, "deleted", "Backup of files deleted", backup.CreatedAt.Format(time.RFC3339))
		writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
	}
}

func (s *server) handleFileBackupList(w http.ResponseWriter, r *http.Request) {
	apps, err := s.store.ListAppsWithFiles(r.Context())
	if err != nil {
		s.writeFileBackupError(w, r, err)
		return
	}
	deleted, err := s.store.ListDeletedAppFileBackups(r.Context())
	if err != nil {
		s.writeFileBackupError(w, r, err)
		return
	}
	var volumes []*repository.FileVolume
	for _, app := range apps {
		for i := range app.Volumes {
			volumes = append(volumes, &app.Volumes[i])
		}
	}
	s.addVolumeSizes(r.Context(), volumes)
	writeJSON(w, http.StatusOK, map[string]any{"apps": apps, "deleted": deleted})
}

// addVolumeSizes leaves the sizes out when Docker takes too long: it counts
// every file.
func (s *server) addVolumeSizes(ctx context.Context, volumes []*repository.FileVolume) {
	if s.dockerClient == nil || len(volumes) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	sizes, err := docker.AppVolumeUsage(ctx, s.dockerClient)
	if err != nil {
		s.log.Warn("read size of app storage failed", "error", err)
		return
	}
	for _, volume := range volumes {
		if size, known := sizes[volume.Name]; known {
			volume.SizeBytes = &size
		}
	}
}

// handleServiceFileBackups serves /api/services/:id/file-backups/:environment.
func (s *server) handleServiceFileBackups(w http.ResponseWriter, r *http.Request, service repository.Service, environmentID string) {
	if service.ServiceType != "application" {
		writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "service_type_not_deployable"})
		return
	}
	if _, err := s.store.GetServiceEnvironment(r.Context(), service.ID, environmentID); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"status": "error", "error": repository.ErrEnvironmentNotFound.Error()})
		return
	}
	switch r.Method {
	case http.MethodGet:
		s.writeServiceFileBackups(w, r, service.ID, environmentID)
	case http.MethodPost:
		schedule, err := s.store.GetFileBackupSchedule(r.Context(), service.ID, environmentID)
		if err != nil {
			s.writeFileBackupError(w, r, err)
			return
		}
		backup, err := s.store.QueueFileBackup(r.Context(), schedule, "manual", "operator")
		if err != nil {
			s.writeFileBackupError(w, r, err)
			return
		}
		writeJSON(w, http.StatusAccepted, map[string]any{"status": "queued", "backup": backup})
	case http.MethodPut:
		s.handleFileBackupSchedule(w, r, service, environmentID)
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
	}
}

func (s *server) writeServiceFileBackups(w http.ResponseWriter, r *http.Request, serviceID, environmentID string) {
	var schedule *repository.FileBackupSchedule
	saved, err := s.store.GetFileBackupSchedule(r.Context(), serviceID, environmentID)
	if err == nil {
		schedule = &saved
	} else if !errors.Is(err, repository.ErrFileBackupNoSchedule) {
		s.writeFileBackupError(w, r, err)
		return
	}
	folders, err := s.store.ListFileVolumes(r.Context(), serviceID, environmentID)
	if err != nil {
		s.writeFileBackupError(w, r, err)
		return
	}
	backups, err := s.store.ListFileBackups(r.Context(), serviceID, environmentID)
	if err != nil {
		s.writeFileBackupError(w, r, err)
		return
	}
	restore, err := s.store.LastFileRestore(r.Context(), serviceID, environmentID)
	if err != nil {
		s.writeFileBackupError(w, r, err)
		return
	}
	volumes := make([]*repository.FileVolume, len(folders))
	for i := range folders {
		volumes[i] = &folders[i]
	}
	s.addVolumeSizes(r.Context(), volumes)
	writeJSON(w, http.StatusOK, map[string]any{"schedule": schedule, "folders": folders, "backups": backups, "last_restore": restore})
}

func (s *server) handleFileBackupSchedule(w http.ResponseWriter, r *http.Request, service repository.Service, environmentID string) {
	var schedule repository.FileBackupSchedule
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&schedule); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_json_payload"})
		return
	}
	next, err := platformservices.NextDatabaseBackupSchedule(schedule.Schedule, schedule.Timezone, time.Now().UTC())
	if err != nil || schedule.RetentionDays < 1 || schedule.RetentionDays > maxFileBackupDays {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"status": "error", "error": "backup_schedule_invalid"})
		return
	}
	schedule.ServiceID, schedule.EnvironmentID, schedule.NextScheduledAt = service.ID, environmentID, next
	if err := s.store.SaveFileBackupSchedule(r.Context(), schedule); err != nil {
		s.writeFileBackupError(w, r, err)
		return
	}
	_ = s.store.RecordPlatformEvent(r.Context(), repository.PlatformEventInput{ApplicationID: service.ApplicationID, ServiceID: service.ID, EnvironmentID: environmentID,
		EventType: platformservices.FileBackupScheduleEvent, Status: "updated", Actor: "operator", Message: "File backup schedule updated"})
	writeJSON(w, http.StatusOK, map[string]any{"status": "saved", "schedule": schedule})
}

func (s *server) handleFileBackupRestore(w http.ResponseWriter, r *http.Request, id string) {
	var in struct {
		Confirmation string `json:"confirmation"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_json_payload"})
		return
	}
	backup, err := s.store.GetFileBackup(r.Context(), id)
	if err != nil {
		s.writeFileBackupError(w, r, err)
		return
	}
	service, err := s.store.GetService(r.Context(), backup.ServiceID)
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "file_backup_app_deleted"})
		return
	}
	if strings.TrimSpace(in.Confirmation) != service.Name {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"status": "error", "error": "file_restore_confirmation_mismatch"})
		return
	}
	if err := s.store.QueueFileRestore(r.Context(), backup, platformservices.DeployLockKey(backup.ServiceID, backup.EnvironmentID), "operator"); err != nil {
		s.writeFileBackupError(w, r, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]string{"status": "queued"})
}

var notInFileName = regexp.MustCompile(`[^a-z0-9]+`)

func (s *server) handleFileBackupDownload(w http.ResponseWriter, r *http.Request, id string) {
	backup, err := s.store.GetFileBackup(r.Context(), id)
	if err != nil {
		s.writeFileBackupError(w, r, err)
		return
	}
	name := strings.Trim(notInFileName.ReplaceAllString(strings.ToLower(backup.ServiceName+"-"+backup.EnvironmentName), "-"), "-")
	out := &downloadWriter{response: w, name: fmt.Sprintf("%s-files-%s.tar.gz", name, backup.CreatedAt.Format("2006-01-02-1504"))}
	archive := gzip.NewWriter(out)
	err = s.fileBackups.Read(r.Context(), backup, archive)
	if err == nil {
		err = archive.Close()
	}
	if err == nil {
		s.recordFileBackupEvent(r, backup, platformservices.FileBackupEvent, "downloaded", "Backup of files downloaded", backup.CreatedAt.Format(time.RFC3339))
		return
	}
	if !out.started {
		s.requestLog(r).Error("download file backup failed", "backup_id", backup.ID, "error", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"status": "error", "error": platformservices.PublicCode(err)})
		return
	}
	s.requestLog(r).Warn("download file backup stopped", "backup_id", backup.ID, "error", err)
	// Half a file must not look like a whole one, so the browser has to see the
	// connection break.
	panic(http.ErrAbortHandler)
}

// downloadWriter sends its headers with the first bytes, so that a problem
// before them can still become an error page.
type downloadWriter struct {
	response http.ResponseWriter
	name     string
	started  bool
}

func (w *downloadWriter) Write(value []byte) (int, error) {
	if !w.started {
		w.started = true
		w.response.Header().Set("Content-Type", "application/gzip")
		w.response.Header().Set("Content-Disposition", `attachment; filename="`+w.name+`"`)
		w.response.Header().Set("Cache-Control", "no-store")
	}
	return w.response.Write(value)
}

func (s *server) recordFileBackupEvent(r *http.Request, backup repository.FileBackup, event, status, message, detail string) {
	_ = s.store.RecordPlatformEvent(r.Context(), repository.PlatformEventInput{ApplicationID: backup.ApplicationID, ServiceID: backup.ServiceID, EnvironmentID: backup.EnvironmentID,
		EventType: event, Status: status, Actor: "operator", Message: message, Detail: detail})
}
