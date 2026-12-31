package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/furious-fury/HostForge/internal/repository"
	platformservices "github.com/furious-fury/HostForge/internal/services"
)

func TestScheduledJobs(t *testing.T) {
	s := newAPITestServer(t)
	s.cfg.DataDir = t.TempDir()
	s.scheduledJobs = platformservices.NewScheduledJobs(s.log, s.cfg, s.store, s.envSealer, nil)
	ctx := t.Context()
	project, err := s.store.CreateApplication(ctx, "Shop", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := s.store.ListApplicationEnvironments(ctx, project.ID)
	if err != nil {
		t.Fatal(err)
	}
	environment := environments[0].ID
	add := func(name, runtime string) string {
		t.Helper()
		service, err := s.store.CreateService(ctx, repository.CreateServiceInput{ApplicationID: project.ID, Name: name, RepoURL: "https://github.com/acme/web", DeployRuntime: runtime, InitialEnvironmentID: environment, InitialBranch: "main"})
		if err != nil {
			t.Fatal(err)
		}
		return "services/" + service.ID + "/scheduled-jobs/"
	}
	call := func(method, path, body string, code int, want string) string {
		t.Helper()
		recorder, request := httptest.NewRecorder(), httptest.NewRequest(method, "/api/"+path, strings.NewReader(body))
		switch {
		case strings.HasPrefix(path, "services/"):
			s.handleServices(recorder, request)
		case strings.HasPrefix(path, "scheduled-job-runs/"):
			s.handleScheduledJobRuns(recorder, request)
		default:
			s.handleScheduledJobs(recorder, request)
		}
		if recorder.Code != code || !strings.Contains(recorder.Body.String(), want) {
			t.Fatalf("%s %s = %d %s, want %d %s", method, path, recorder.Code, recorder.Body, code, want)
		}
		return recorder.Body.String()
	}
	job := func(name, command, schedule string, minutes int) string {
		return fmt.Sprintf(`{"enabled":true,"name":%q,"command":%q,"schedule":%q,"timezone":"Europe/Berlin","timeout_minutes":%d}`, name, command, schedule, minutes)
	}
	app := add("web", "")
	good := job("Nightly", "npm run report", "0 3 * * *", 60)
	call(http.MethodGet, app+environment, "", http.StatusOK, `{"jobs":[]}`)
	call(http.MethodGet, app+"unknown", "", http.StatusNotFound, "environment_not_found")
	call(http.MethodPost, add("stack", platformservices.ComposeRuntime)+environment, good, http.StatusConflict, "scheduled_job_compose")
	call(http.MethodPost, app+environment, job(" ", "x", "0 3 * * *", 60), http.StatusUnprocessableEntity, "scheduled_job_name_invalid")
	call(http.MethodPost, app+environment, job("a", "", "0 3 * * *", 60), http.StatusUnprocessableEntity, "scheduled_job_command_invalid")
	call(http.MethodPost, app+environment, job("a", "x", "0 0 30 2 *", 60), http.StatusUnprocessableEntity, "scheduled_job_schedule_invalid")
	call(http.MethodPost, app+environment, job("a", "x", "0 3 * * *", 1441), http.StatusUnprocessableEntity, "scheduled_job_timeout_invalid")

	var saved struct {
		Job repository.ScheduledJob `json:"job"`
	}
	if err := json.Unmarshal([]byte(call(http.MethodPost, app+environment, good, http.StatusOK, `"last_run":null`)), &saved); err != nil {
		t.Fatal(err)
	}
	call(http.MethodPost, app+environment, good, http.StatusConflict, "scheduled_job_name_taken")
	path := "scheduled-jobs/" + saved.Job.ID
	call(http.MethodPut, path, job("Hourly", "npm run report", "0 * * * *", 5), http.StatusOK, `"name":"Hourly"`)
	call(http.MethodGet, "scheduled-jobs", "", http.StatusOK, `"service_name":"web"`)
	call(http.MethodGet, "scheduled-jobs/unknown/runs", "", http.StatusNotFound, "scheduled_job_not_found")

	var started struct {
		Run repository.ScheduledJobRun `json:"run"`
	}
	if err := json.Unmarshal([]byte(call(http.MethodPost, path+"/runs", "", http.StatusAccepted, `"status":"queued"`)), &started); err != nil {
		t.Fatal(err)
	}
	call(http.MethodPost, path+"/runs", "", http.StatusConflict, "scheduled_job_busy")
	call(http.MethodDelete, path, "", http.StatusConflict, "scheduled_job_busy")
	run := "scheduled-job-runs/" + started.Run.ID
	call(http.MethodGet, run+"/log", "", http.StatusOK, `"log":""`)
	log := s.scheduledJobs.LogPath(started.Run.ID)
	if err := os.MkdirAll(filepath.Dir(log), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(log, []byte("3 reports sent\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	call(http.MethodGet, run+"/log", "", http.StatusOK, `3 reports sent`)
	call(http.MethodGet, "scheduled-job-runs/unknown/log", "", http.StatusNotFound, "scheduled_job_run_not_found")
	call(http.MethodPost, run+"/stop", "", http.StatusAccepted, "stopping")
	call(http.MethodGet, path+"/runs", "", http.StatusOK, `"status":"cancelled"`)
	call(http.MethodDelete, path, "", http.StatusOK, "deleted")
	if _, err := os.Stat(log); !os.IsNotExist(err) {
		t.Errorf("the output of a deleted job is still there: %v", err)
	}
}
