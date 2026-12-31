package services

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/repository"
)

func TestJobsThatAreDueRunOnce(t *testing.T) {
	ctx := t.Context()
	store, serviceID, environmentID := seedSweepFixture(t)
	if _, err := store.UpdateServiceEnvironment(ctx, serviceID, environmentID, "main", false); err != nil {
		t.Fatal(err)
	}
	jobs := NewScheduledJobs(discardLog(), &config.Config{DataDir: t.TempDir()}, store, nil, nil)
	now := time.Now().UTC()
	job, err := store.SaveScheduledJob(ctx, repository.ScheduledJob{ServiceID: serviceID, EnvironmentID: environmentID, Name: "a", Command: "a", Schedule: "0 3 * * *", Timezone: "UTC", TimeoutMinutes: 5, Enabled: true, NextRunAt: now.Add(-48 * time.Hour)})
	if err != nil {
		t.Fatal(err)
	}
	due := func(wantRuns int) {
		t.Helper()
		if err := store.SetNextScheduledJobRun(ctx, job.ID, now.Add(-time.Minute)); err != nil {
			t.Fatal(err)
		}
		jobs.queueDue(ctx, now)
		runs, err := store.ListScheduledJobRuns(ctx, job.ID)
		if err != nil || len(runs) != wantRuns {
			t.Fatalf("runs = %d, %v, want %d", len(runs), err, wantRuns)
		}
		// Also when nothing ran, so a missed time does not come back later.
		if got, err := store.GetScheduledJob(ctx, job.ID); err != nil || !got.NextRunAt.After(now) {
			t.Fatalf("next run = %s, %v", got.NextRunAt, err)
		}
	}
	if err := store.SetServiceDesiredState(ctx, serviceID, environmentID, "stopped"); err != nil {
		t.Fatal(err)
	}
	due(0)
	if err := store.SetServiceDesiredState(ctx, serviceID, environmentID, "running"); err != nil {
		t.Fatal(err)
	}
	due(1)
	// The first run is not done.
	due(1)
	job.Enabled = false
	if _, err := store.SaveScheduledJob(ctx, job); err != nil {
		t.Fatal(err)
	}
	if list, err := store.ListDueScheduledJobs(ctx, now.AddDate(1, 0, 0)); err != nil || len(list) != 0 {
		t.Fatalf("a job that is off is due: %+v, %v", list, err)
	}
}

func TestNextScheduledJobRun(t *testing.T) {
	at := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	if next, err := NextScheduledJobRun("0 3 * * *", "Europe/Berlin", at); err != nil || !next.Equal(time.Date(2026, 1, 2, 2, 0, 0, 0, time.UTC)) {
		t.Errorf("next = %s, %v", next, err)
	}
	for _, schedule := range []string{"", "often", "0 0 30 2 *"} {
		if next, err := NextScheduledJobRun(schedule, "UTC", at); err == nil {
			t.Errorf("%q = %s, want refused", schedule, next)
		}
	}
}

func TestJobLogKeepsTheEnd(t *testing.T) {
	path := filepath.Join(t.TempDir(), "jobs", "run.log")
	out, err := openJobLog(path)
	if err != nil {
		t.Fatal(err)
	}
	line := strings.Repeat("x", 1023) + "\n"
	for range 5000 {
		if n, err := out.Write([]byte(line)); err != nil || n != len(line) {
			t.Fatalf("write = %d, %v", n, err)
		}
	}
	if _, err := out.Write([]byte("the reason\n")); err != nil {
		t.Fatal(err)
	}
	if err := out.Close(); err != nil {
		t.Fatal(err)
	}
	text, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(text) > jobLogLimit || len(text) < jobLogKept || !strings.HasPrefix(string(text), "hostforge: the output is long") || !strings.HasSuffix(string(text), line+"the reason\n") {
		t.Fatalf("log has %d bytes, starts with %q", len(text), text[:60])
	}
}

func TestOutputOfForgottenRunsGoes(t *testing.T) {
	store, _, _ := seedSweepFixture(t)
	jobs := NewScheduledJobs(discardLog(), &config.Config{DataDir: t.TempDir()}, store, nil, nil)
	if err := jobs.RemoveOldRuns(t.Context()); err != nil {
		t.Fatalf("without a folder: %v", err)
	}
	out, err := openJobLog(jobs.LogPath("gone"))
	if err != nil {
		t.Fatal(err)
	}
	_ = out.Close()
	if err := jobs.RemoveOldRuns(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(jobs.LogPath("gone")); !os.IsNotExist(err) {
		t.Fatalf("the file is still there: %v", err)
	}
}
