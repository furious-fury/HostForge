//go:build e2e

package services_test

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/services"
	"github.com/furious-fury/HostForge/internal/workers"
)

// TestScheduledJobsEndToEnd runs jobs that write to the storage of the app, so
// the app itself shows that they have the same files.
func TestScheduledJobsEndToEnd(t *testing.T) {
	h := newDeployHarness(t)
	service, environment := h.target.Service.ID, h.target.Environment.ID
	folder, err := h.store.AddAppStorage(h.ctx, service, "/data")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := docker.RemoveAppVolume(context.Background(), h.docker, "hostforge-app-"+folder.ID+"-"+environment); err != nil {
			t.Errorf("clean up volume: %v", err)
		}
	})
	t.Cleanup(h.removeDockerResources)

	log := slog.New(slog.NewTextHandler(os.Stdout, nil))
	jobs := services.NewScheduledJobs(log, h.cfg, h.store, nil, h.docker)
	ctx, stop := context.WithCancel(h.ctx)
	runtime, err := workers.New(workers.Config{Log: log, Store: h.store, Concurrency: services.ScheduledJobConcurrency, PollInterval: 100 * time.Millisecond, CancelPoll: 200 * time.Millisecond, SkipRecovery: true})
	if err != nil {
		t.Fatal(err)
	}
	if err := runtime.Register(jobs); err != nil {
		t.Fatal(err)
	}
	if err := runtime.Start(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { stop(); _ = runtime.Wait(context.Background()) })

	add := func(name, command string) repository.ScheduledJob {
		t.Helper()
		job, err := h.store.SaveScheduledJob(h.ctx, repository.ScheduledJob{ServiceID: service, EnvironmentID: environment, Name: name, Command: command, Schedule: "0 3 1 1 *", Timezone: "UTC", TimeoutMinutes: 1, Enabled: true, NextRunAt: time.Now().Add(time.Hour)})
		if err != nil {
			t.Fatal(err)
		}
		return job
	}
	start := func(job repository.ScheduledJob) string {
		t.Helper()
		run, err := h.store.QueueScheduledJobRun(h.ctx, job, "manual", "operator")
		if err != nil {
			t.Fatal(err)
		}
		return run.ID
	}
	wait := func(id, status, code string, exit int, output string) {
		t.Helper()
		var run repository.ScheduledJobRun
		deadline := time.Now().Add(90 * time.Second)
		for {
			var err error
			if run, err = h.store.GetScheduledJobRun(h.ctx, id); err != nil {
				t.Fatal(err)
			}
			if run.Status != "queued" && run.Status != "running" {
				break
			}
			if time.Now().After(deadline) {
				t.Fatalf("run did not end: %+v", run)
			}
			time.Sleep(100 * time.Millisecond)
		}
		got := -1
		if run.ExitCode != nil {
			got = *run.ExitCode
		}
		text, err := os.ReadFile(jobs.LogPath(id))
		if err != nil {
			t.Fatal(err)
		}
		if run.Status != status || run.ErrorCode != code || got != exit || !strings.Contains(string(text), output) {
			t.Errorf("run = %s %s exit %d, want %s %s exit %d with %q:\n%s", run.Status, run.ErrorCode, got, status, code, exit, output, text)
		}
	}
	running := func(id string) {
		t.Helper()
		eventually(t, "the job to start", func() error {
			if text, err := os.ReadFile(jobs.LogPath(id)); err != nil || !strings.Contains(string(text), "\nwaiting\n") {
				return fmt.Errorf("log = %q, %v", text, err)
			}
			return nil
		})
	}

	report := add("report", `echo "port-$PORT" > /data/note && echo "report is ready"`)
	wait(start(report), "failed", "scheduled_job_no_version", -1, "the app has no version that is live")

	h.commitVersion("v1")
	app := h.deploy()
	// It takes a minute, so the rest goes on meanwhile.
	stuck := start(add("stuck", "echo waiting; sleep 600"))

	wait(start(report), "success", "", 0, "\nreport is ready\n")
	if note, err := getPath(app.container.HostPort, "/data/note"); err != nil || strings.TrimSpace(note) != "port-8080" {
		t.Errorf("note = %q, %v", note, err)
	}
	broken := add("broken", "echo no such table >&2; exit 7")
	wait(start(broken), "failed", "scheduled_job_exit_code", 7, "\nno such table\n")
	wait(start(broken), "failed", "scheduled_job_exit_code", 7, "hostforge: the job failed: it ended with exit code 7")

	// Stopping one says nothing about the job.
	slow := add("slow", "echo waiting; sleep 600")
	stopped := start(slow)
	running(stopped)
	if _, err := h.store.RequestOperationCancellation(h.ctx, stopped); err != nil {
		t.Fatal(err)
	}
	wait(stopped, "cancelled", "", -1, "it was stopped before its end")

	// The schedule starts one.
	if err := h.store.SetNextScheduledJobRun(h.ctx, report.ID, time.Now().Add(-time.Minute)); err != nil {
		t.Fatal(err)
	}
	jobs.Start(ctx)
	eventually(t, "the scheduled run", func() error {
		runs, err := h.store.ListScheduledJobRuns(h.ctx, report.ID)
		if err != nil || runs[0].TriggerKind != "scheduled" || runs[0].Status != "success" {
			return fmt.Errorf("runs = %+v, %v", runs, err)
		}
		return nil
	})
	wait(stuck, "failed", "scheduled_job_timeout", -1, "it took too long: the limit is 1 min")
	h.assertServing(app, "v1", app.deployment.CommitHash)
	h.assertOnlyContainer(app)

	events, err := h.store.ListPlatformEvents(h.ctx, "", service, services.ScheduledJobEvent, 50)
	if err != nil {
		t.Fatal(err)
	}
	var messages []string
	for _, event := range events {
		messages = append(messages, event.Message+" "+event.ErrorCode)
	}
	want := `Scheduled job "stuck" failed scheduled_job_timeout|Scheduled job "broken" failed scheduled_job_exit_code|Scheduled job "report" works again |Scheduled job "report" failed scheduled_job_no_version`
	if got := strings.Join(messages, "|"); got != want {
		t.Errorf("events = %s\nwant %s", got, want)
	}

	// A job goes with its app.
	running(start(slow))
	if _, err := services.DeleteServiceAndRuntime(h.ctx, log, h.cfg, h.store, h.docker, service, nil); err != nil {
		t.Fatal(err)
	}
	if ids, err := h.serviceContainerIDs(h.ctx); err != nil || len(ids) != 0 {
		t.Errorf("containers after the app is deleted = %v, %v", ids, err)
	}
}
