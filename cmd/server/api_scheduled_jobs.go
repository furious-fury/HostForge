package main

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/furious-fury/HostForge/internal/logs"
	"github.com/furious-fury/HostForge/internal/repository"
	platformservices "github.com/furious-fury/HostForge/internal/services"
)

const (
	maxScheduledJobMinutes = 24 * 60
	maxScheduledJobName    = 60
	maxScheduledJobCommand = 2000
)

var scheduledJobStatus = map[error]int{
	repository.ErrScheduledJobNotFound:    http.StatusNotFound,
	repository.ErrScheduledJobRunNotFound: http.StatusNotFound,
	repository.ErrScheduledJobNameTaken:   http.StatusConflict,
	repository.ErrScheduledJobBusy:        http.StatusConflict,
	repository.ErrScheduledJobRestore:     http.StatusConflict,
}

func (s *server) writeScheduledJobError(w http.ResponseWriter, r *http.Request, err error) {
	for known, status := range scheduledJobStatus {
		if errors.Is(err, known) {
			writeJSON(w, status, map[string]string{"status": "error", "error": known.Error()})
			return
		}
	}
	s.requestLog(r).Error("scheduled job request failed", "error", err)
	writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "scheduled_job_request_failed"})
}

// handleServiceScheduledJobs serves /api/services/:id/scheduled-jobs/:environment.
func (s *server) handleServiceScheduledJobs(w http.ResponseWriter, r *http.Request, service repository.Service, environmentID string) {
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
		jobs, err := s.store.ListServiceScheduledJobs(r.Context(), service.ID, environmentID)
		if err != nil {
			s.writeScheduledJobError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"jobs": jobs})
	case http.MethodPost:
		if service.DeployRuntime == platformservices.ComposeRuntime {
			writeJSON(w, http.StatusConflict, map[string]string{"status": "error", "error": "scheduled_job_compose"})
			return
		}
		s.saveScheduledJob(w, r, repository.ScheduledJob{ServiceID: service.ID, EnvironmentID: environmentID, ApplicationID: service.ApplicationID})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
	}
}

// handleScheduledJobs serves /api/scheduled-jobs, and one job below it.
func (s *server) handleScheduledJobs(w http.ResponseWriter, r *http.Request) {
	id, action, _ := strings.Cut(strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/scheduled-jobs"), "/"), "/")
	if id == "" {
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
			return
		}
		jobs, err := s.store.ListScheduledJobs(r.Context())
		if err != nil {
			s.writeScheduledJobError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"jobs": jobs})
		return
	}
	job, err := s.store.GetScheduledJob(r.Context(), id)
	if err != nil {
		s.writeScheduledJobError(w, r, err)
		return
	}
	switch {
	case r.Method == http.MethodPut && action == "":
		s.saveScheduledJob(w, r, job)
	case r.Method == http.MethodDelete && action == "":
		if err := s.store.DeleteScheduledJob(r.Context(), job.ID); err != nil {
			s.writeScheduledJobError(w, r, err)
			return
		}
		if err := s.scheduledJobs.RemoveOldRuns(r.Context()); err != nil {
			s.requestLog(r).Warn("remove the runs of a deleted job failed", "error", err)
		}
		s.recordScheduledJobEvent(r, job, "deleted", "Scheduled job deleted")
		writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
	case r.Method == http.MethodGet && action == "runs":
		runs, err := s.store.ListScheduledJobRuns(r.Context(), job.ID)
		if err != nil {
			s.writeScheduledJobError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"runs": runs})
	case r.Method == http.MethodPost && action == "runs":
		run, err := s.store.QueueScheduledJobRun(r.Context(), job, "manual", "operator")
		if err != nil {
			s.writeScheduledJobError(w, r, err)
			return
		}
		writeJSON(w, http.StatusAccepted, map[string]any{"status": "queued", "run": run})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
	}
}

// saveScheduledJob takes the fields of the form and keeps the rest of job.
func (s *server) saveScheduledJob(w http.ResponseWriter, r *http.Request, job repository.ScheduledJob) {
	var in struct {
		Name           string `json:"name"`
		Command        string `json:"command"`
		Schedule       string `json:"schedule"`
		Timezone       string `json:"timezone"`
		TimeoutMinutes int    `json:"timeout_minutes"`
		Enabled        bool   `json:"enabled"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16<<10)).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"status": "error", "error": "invalid_json_payload"})
		return
	}
	job.Name, job.Command = strings.TrimSpace(in.Name), strings.TrimSpace(in.Command)
	job.Schedule, job.Timezone, job.TimeoutMinutes, job.Enabled = strings.TrimSpace(in.Schedule), in.Timezone, in.TimeoutMinutes, in.Enabled
	problem := ""
	next, err := platformservices.NextScheduledJobRun(job.Schedule, job.Timezone, time.Now().UTC())
	switch {
	case job.Name == "" || utf8.RuneCountInString(job.Name) > maxScheduledJobName || strings.ContainsAny(job.Name, "\r\n"):
		problem = "scheduled_job_name_invalid"
	case job.Command == "" || len(job.Command) > maxScheduledJobCommand || strings.ContainsRune(job.Command, 0):
		problem = "scheduled_job_command_invalid"
	case err != nil:
		problem = "scheduled_job_schedule_invalid"
	case job.TimeoutMinutes < 1 || job.TimeoutMinutes > maxScheduledJobMinutes:
		problem = "scheduled_job_timeout_invalid"
	}
	if problem != "" {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"status": "error", "error": problem})
		return
	}
	job.NextRunAt = next
	added := job.ID == ""
	job, err = s.store.SaveScheduledJob(r.Context(), job)
	if err != nil {
		s.writeScheduledJobError(w, r, err)
		return
	}
	if added {
		s.recordScheduledJobEvent(r, job, "created", "Scheduled job added")
	} else {
		s.recordScheduledJobEvent(r, job, "updated", "Scheduled job updated")
	}
	writeJSON(w, http.StatusOK, map[string]any{"status": "saved", "job": job})
}

// handleScheduledJobRuns serves /api/scheduled-job-runs/:id/log and /stop.
func (s *server) handleScheduledJobRuns(w http.ResponseWriter, r *http.Request) {
	id, action, _ := strings.Cut(strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/scheduled-job-runs"), "/"), "/")
	run, err := s.store.GetScheduledJobRun(r.Context(), id)
	if err != nil {
		s.writeScheduledJobError(w, r, err)
		return
	}
	switch {
	case r.Method == http.MethodGet && action == "log":
		text, err := logs.TailFile(s.scheduledJobs.LogPath(run.ID), logs.MaxTailBytes, 0)
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			s.writeScheduledJobError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"run": run, "log": string(text)})
	case r.Method == http.MethodPost && action == "stop":
		if _, err := s.store.RequestOperationCancellation(r.Context(), run.ID); err != nil {
			s.writeScheduledJobError(w, r, err)
			return
		}
		writeJSON(w, http.StatusAccepted, map[string]string{"status": "stopping"})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
	}
}

func (s *server) recordScheduledJobEvent(r *http.Request, job repository.ScheduledJob, status, message string) {
	_ = s.store.RecordPlatformEvent(r.Context(), repository.PlatformEventInput{ApplicationID: job.ApplicationID, ServiceID: job.ServiceID, EnvironmentID: job.EnvironmentID,
		EventType: platformservices.ScheduledJobEvent, Status: status, Actor: "operator", Message: message, Detail: job.Name})
}
