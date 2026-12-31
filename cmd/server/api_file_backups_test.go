package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/furious-fury/HostForge/internal/repository"
	platformservices "github.com/furious-fury/HostForge/internal/services"
)

func TestFileBackups(t *testing.T) {
	s := newAPITestServer(t)
	ctx := t.Context()
	var err error
	if s.fileBackups, err = platformservices.NewFileBackups(s.log, s.cfg, s.store, s.envSealer, nil); err != nil {
		t.Fatal(err)
	}
	project, err := s.store.CreateApplication(ctx, "Shop", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := s.store.ListApplicationEnvironments(ctx, project.ID)
	if err != nil {
		t.Fatal(err)
	}
	environment := environments[0].ID
	service, err := s.store.CreateService(ctx, repository.CreateServiceInput{ApplicationID: project.ID, Name: "web", RepoURL: "https://github.com/acme/web", InitialEnvironmentID: environment, InitialBranch: "main"})
	if err != nil {
		t.Fatal(err)
	}
	bucket, err := s.store.CreateBackupDestination(ctx, repository.CreateBackupDestinationInput{Name: "R2", Provider: "s3", Endpoint: "http://127.0.0.1:1", Region: "auto", Bucket: "b", AccessKeyCT: []byte("a"), SecretKeyCT: []byte("s")})
	if err != nil {
		t.Fatal(err)
	}
	call := func(method, path, body string, code int, want string) {
		t.Helper()
		recorder, request := httptest.NewRecorder(), httptest.NewRequest(method, "/api/"+path, strings.NewReader(body))
		if strings.HasPrefix(path, "services/") {
			s.handleServices(recorder, request)
		} else {
			s.handleFileBackups(recorder, request)
		}
		if recorder.Code != code || !strings.Contains(recorder.Body.String(), want) {
			t.Fatalf("%s %s = %d %s, want %d %s", method, path, recorder.Code, recorder.Body, code, want)
		}
	}
	app := "services/" + service.ID + "/file-backups/" + environment
	schedule := func(cron, days, destination string) string {
		return `{"enabled":true,"schedule":"` + cron + `","timezone":"Europe/Berlin","retention_days":` + days + `,"destination_id":"` + destination + `"}`
	}
	call(http.MethodGet, "file-backups", "", http.StatusOK, `{"apps":[],"deleted":[]}`)
	call(http.MethodGet, app, "", http.StatusOK, `{"backups":[],"folders":[],"last_restore":null,"schedule":null}`)
	call(http.MethodGet, "services/"+service.ID+"/file-backups/unknown", "", http.StatusNotFound, "environment_not_found")
	call(http.MethodPost, app, "", http.StatusConflict, "file_backup_no_schedule")
	call(http.MethodPut, app, schedule("often", "7", bucket.ID), http.StatusUnprocessableEntity, "backup_schedule_invalid")
	call(http.MethodPut, app, schedule("0 0 31 2 *", "7", bucket.ID), http.StatusUnprocessableEntity, "backup_schedule_invalid")
	call(http.MethodPut, app, schedule("0 2 * * *", "0", bucket.ID), http.StatusUnprocessableEntity, "backup_schedule_invalid")
	call(http.MethodPut, app, schedule("0 2 * * *", "7", "unknown"), http.StatusUnprocessableEntity, "backup_destination_not_found")
	call(http.MethodPut, app, schedule("0 2 * * *", "7", bucket.ID), http.StatusOK, `"retention_days":7`)
	call(http.MethodPost, app, "", http.StatusConflict, "file_backup_no_files")
	call(http.MethodGet, "services/"+service.ID, "", http.StatusOK, `"has_files_to_back_up":false`)

	folder, err := s.store.AddAppStorage(ctx, service.ID, "/data")
	if err != nil {
		t.Fatal(err)
	}
	call(http.MethodGet, "services/"+service.ID, "", http.StatusOK, `"has_files_to_back_up":true`)
	if err := s.store.SaveAppVolume(ctx, repository.AppVolume{Name: "files", StorageID: folder.ID, EnvironmentID: environment}); err != nil {
		t.Fatal(err)
	}
	call(http.MethodPost, app, "", http.StatusAccepted, `"status":"queued"`)
	call(http.MethodPost, app, "", http.StatusConflict, "file_backup_busy")
	call(http.MethodGet, "file-backups", "", http.StatusOK, `"folders":[{"path":"/data"}]`)

	backups, err := s.store.ListFileBackups(ctx, service.ID, environment)
	if err != nil || len(backups) != 1 {
		t.Fatalf("backups = %+v, %v", backups, err)
	}
	backup := "file-backups/" + backups[0].ID
	call(http.MethodPost, "file-backups/unknown/restore", `{}`, http.StatusNotFound, "file_backup_not_found")
	call(http.MethodPost, backup+"/restore", `{"confirmation":"api"}`, http.StatusUnprocessableEntity, "file_restore_confirmation_mismatch")
	call(http.MethodPost, backup+"/restore", `{"confirmation":"web"}`, http.StatusConflict, "file_backup_unusable")
	call(http.MethodGet, backup+"/download", "", http.StatusBadGateway, "file_backup_unusable")
	call(http.MethodDelete, backup, "", http.StatusConflict, "file_backup_busy")
}
