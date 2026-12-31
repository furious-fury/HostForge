package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/repository"
	platformservices "github.com/furious-fury/HostForge/internal/services"
)

// While a restore replaces the data of a database, nothing may start a job or an
// app that writes to it.
func TestAppsAndJobsWaitForARestoreOfTheirDatabase(t *testing.T) {
	s := newAPITestServer(t)
	s.scheduledJobs = platformservices.NewScheduledJobs(s.log, s.cfg, s.store, s.envSealer, nil)
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	project, err := s.store.CreateApplication(ctx, "Shop", "")
	must(err)
	environments, err := s.store.ListApplicationEnvironments(ctx, project.ID)
	must(err)
	environment := environments[0].ID
	database, err := s.store.CreateDatabaseService(ctx, repository.CreateDatabaseServiceInput{ApplicationID: project.ID, Name: "orders", Engine: "postgresql", DefaultVersion: "18", Instances: []repository.CreateDatabaseInstanceInput{{EnvironmentID: environment, EngineVersion: "18", ImageRef: "postgres@sha256:test", NetworkAlias: "orders-ab12", InternalPort: 5432, VolumeName: "orders", ResourcePreset: "development", CPULimitMillis: 500, MemoryLimitBytes: 512 << 20, DatabaseName: "app", Username: "app", PasswordCT: []byte{1}, AdminPasswordCT: []byte{2}}}})
	must(err)
	instance := database.Instances[0].ID
	_, err = s.store.UpdateDatabaseOperation(ctx, database.Operations[0].ID, "success", "ready", 100, "", "")
	must(err)
	_, err = s.store.UpdateDatabaseInstanceState(ctx, instance, repository.UpdateDatabaseInstanceStateInput{DockerContainerID: "c", DesiredState: "running", Status: "healthy"})
	must(err)
	bucket, err := s.store.CreateBackupDestination(ctx, repository.CreateBackupDestinationInput{Name: "R2", Provider: "s3", Endpoint: "https://s3.example.com", Region: "auto", Bucket: "b", AccessKeyCT: []byte("a"), SecretKeyCT: []byte("s")})
	must(err)
	_, err = s.store.UpsertDatabaseBackupPolicy(ctx, instance, bucket.ID, true, "0 2 * * *", "UTC", 30, time.Now().Add(time.Hour))
	must(err)
	backup, _, err := s.store.QueueDatabaseBackup(ctx, instance, bucket.ID, "manual", "operator", 30, 60)
	must(err)
	_, err = s.store.CompleteDatabaseBackup(ctx, backup.ID, repository.CompleteDatabaseBackupInput{Status: "success", ObjectKey: "k", ArchiveFormat: "custom", Checksum: "c", CompressedSize: 1, EncryptionAlgorithm: "aead", EncryptedDataKey: []byte("k")})
	must(err)

	addJob := func(name, host string) repository.ScheduledJob {
		t.Helper()
		app, err := s.store.CreateService(ctx, repository.CreateServiceInput{ApplicationID: project.ID, Name: name, RepoURL: "https://github.com/acme/web", InitialEnvironmentID: environment, InitialBranch: "main"})
		must(err)
		value, err := s.envSealer.Seal([]byte("postgresql://app:secret@" + host + ":5432/app"))
		must(err)
		_, err = s.store.UpsertEnvironmentVariable(ctx, project.ID, environment, app.ID, "DATABASE_URL", value, "last")
		must(err)
		job, err := s.store.SaveScheduledJob(ctx, repository.ScheduledJob{ServiceID: app.ID, EnvironmentID: environment, Name: name, Command: "x", Schedule: "0 3 * * *", Timezone: "UTC", TimeoutMinutes: 5, Enabled: true, NextRunAt: time.Now().Add(time.Hour)})
		must(err)
		return job
	}
	uses, other := addJob("uses-it", "orders-ab12"), addJob("other", "somewhere-else")
	call := func(handler http.HandlerFunc, path, body string, code int, want string) {
		t.Helper()
		recorder := httptest.NewRecorder()
		handler(recorder, httptest.NewRequest(http.MethodPost, "/api/"+path, strings.NewReader(body)))
		if recorder.Code != code || !strings.Contains(recorder.Body.String(), want) {
			t.Fatalf("%s = %d %s, want %d %s", path, recorder.Code, recorder.Body, code, want)
		}
	}
	runNow := func(job repository.ScheduledJob, code int, want string) {
		t.Helper()
		call(s.handleScheduledJobs, "scheduled-jobs/"+job.ID+"/runs", "", code, want)
	}
	restore := func(code int, want string) {
		t.Helper()
		call(s.handleDatabaseBackups, "database-backups/"+backup.ID+"/restore", `{"mode":"replace_current","target_instance_id":"`+instance+`","confirmation":"orders"}`, code, want)
	}

	button := func(job repository.ScheduledJob, action string, code int, want string) {
		t.Helper()
		call(s.handleServices, "services/"+job.ServiceID+"/environments/"+environment+"/"+action, "", code, want)
	}

	runNow(uses, http.StatusAccepted, "queued")
	restore(http.StatusConflict, "database_restore_job_runs")
	runs, err := s.store.ListScheduledJobRuns(ctx, uses.ID)
	must(err)
	call(s.handleScheduledJobRuns, "scheduled-job-runs/"+runs[0].ID+"/stop", "", http.StatusAccepted, "stopping")
	restore(http.StatusAccepted, "queued")
	runNow(uses, http.StatusConflict, "scheduled_job_restore_runs")
	runNow(other, http.StatusAccepted, "queued")
	for _, action := range []string{"stop", "restart"} {
		button(uses, action, http.StatusConflict, "service_database_restore_runs")
		// These apps have no version that could start.
		button(other, action, http.StatusConflict, "runtime_no_active_deployment")
	}
}
