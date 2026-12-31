package repository

import (
	"errors"
	"testing"
	"time"
)

func newJob(test *fileBackupTest, name string) ScheduledJob {
	test.Helper()
	job, err := test.store.SaveScheduledJob(test.Context(), ScheduledJob{
		ServiceID: test.schedule.ServiceID, EnvironmentID: test.schedule.EnvironmentID, Name: name, Command: "npm run " + name,
		Schedule: "0 3 * * *", Timezone: "UTC", TimeoutMinutes: 60, Enabled: true, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		test.Fatal(err)
	}
	return job
}

func (test *fileBackupTest) runJob(job ScheduledJob) ScheduledJobRun {
	test.Helper()
	run, err := test.store.QueueScheduledJobRun(test.Context(), job, "manual", "operator")
	if err != nil {
		test.Fatal(err)
	}
	return run
}

func (test *fileBackupTest) endOperation(id, status string) {
	test.Helper()
	if _, err := test.store.db.ExecContext(test.Context(), `UPDATE operations SET status=? WHERE id=?`, status, id); err != nil {
		test.Fatal(err)
	}
}

func TestScheduledJobHasOneRunAtATime(t *testing.T) {
	test := newFileBackupTest(t)
	ctx, job, other := t.Context(), newJob(test, "cleanup"), newJob(test, "report")
	if _, err := test.store.SaveScheduledJob(ctx, ScheduledJob{ServiceID: job.ServiceID, EnvironmentID: job.EnvironmentID, Name: "report", Command: "x", Schedule: "@daily", Timezone: "UTC", TimeoutMinutes: 1}); !errors.Is(err, ErrScheduledJobNameTaken) {
		t.Fatalf("same name: %v", err)
	}
	run := test.runJob(job)
	if run.Status != "queued" || run.Command != "npm run cleanup" {
		t.Fatalf("run = %+v", run)
	}
	if _, err := test.store.QueueScheduledJobRun(ctx, job, "scheduled", "scheduler"); !errors.Is(err, ErrScheduledJobBusy) {
		t.Fatalf("second run: %v", err)
	}
	test.endOperation(test.runJob(other).ID, "success")
	if err := test.store.DeleteScheduledJob(ctx, job.ID); !errors.Is(err, ErrScheduledJobBusy) {
		t.Fatalf("delete while it runs: %v", err)
	}

	// A change of the command does not change what an old run says.
	job.Command = "npm run other"
	job, err := test.store.SaveScheduledJob(ctx, job)
	if err != nil || job.LastRun == nil || job.LastRun.ID != run.ID || job.LastRun.Command != "npm run cleanup" || job.ServiceName != "web" {
		t.Fatalf("job = %+v, %v", job, err)
	}
	test.endOperation(run.ID, "failed")
	if err := test.store.DeleteScheduledJob(ctx, job.ID); err != nil {
		t.Fatal(err)
	}
	if err := test.store.DeleteScheduledJob(ctx, job.ID); !errors.Is(err, ErrScheduledJobNotFound) {
		t.Fatalf("delete again: %v", err)
	}
}

// Half a run may have done its work, so HostForge does not start it again.
func TestInterruptedScheduledJobDoesNotRunAgain(t *testing.T) {
	test := newFileBackupTest(t)
	run := test.runJob(newJob(test, "invoices"))
	if _, err := test.store.ClaimNextOperation(t.Context(), ClaimOptions{Owner: "w", Lease: time.Minute, Kinds: []string{ScheduledJobOperationKind}}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := test.store.RecoverOperations(t.Context(), time.Now()); err != nil {
		t.Fatal(err)
	}
	run, err := test.store.GetScheduledJobRun(t.Context(), run.ID)
	if err != nil || run.Status != "failed" || run.ErrorCode != "interrupted" {
		t.Fatalf("run = %+v, %v", run, err)
	}
}

func TestJobsAndRestoresOfFilesDoNotMix(t *testing.T) {
	test := newFileBackupTest(t)
	ctx, job, backup := t.Context(), newJob(test, "cleanup"), test.queue()
	backup = test.finish(backup, "/data")
	run := test.runJob(job)
	if err := test.store.QueueFileRestore(ctx, backup, "svc", "operator"); !errors.Is(err, ErrFileRestoreJobRuns) {
		t.Fatalf("restore while a job runs: %v", err)
	}
	test.endOperation(run.ID, "success")
	if err := test.store.QueueFileRestore(ctx, backup, "svc", "operator"); err != nil {
		t.Fatal(err)
	}
	if _, err := test.store.QueueScheduledJobRun(ctx, job, "scheduled", "scheduler"); !errors.Is(err, ErrScheduledJobRestore) {
		t.Fatalf("job while a restore runs: %v", err)
	}
}

func TestOldRunsOfScheduledJobsGo(t *testing.T) {
	test := newFileBackupTest(t)
	ctx, busy, quiet := t.Context(), newJob(test, "busy"), newJob(test, "quiet")
	quietRun := test.runJob(quiet)
	test.endOperation(quietRun.ID, "success")
	var ids []string
	for range scheduledJobRunsKept + 2 {
		run := test.runJob(busy)
		test.endOperation(run.ID, "success")
		ids = append(ids, run.ID)
	}
	kept, err := test.store.PruneScheduledJobRuns(ctx)
	if err != nil || len(kept) != scheduledJobRunsKept+1 || kept[ids[0]] || kept[ids[1]] || !kept[ids[2]] || !kept[quietRun.ID] {
		t.Fatalf("kept %d, %v", len(kept), err)
	}
	if err := test.store.DeleteService(ctx, busy.ServiceID); err != nil {
		t.Fatal(err)
	}
	if kept, err = test.store.PruneScheduledJobRuns(ctx); err != nil || len(kept) != 0 {
		t.Fatalf("kept %d after the app is deleted, %v", len(kept), err)
	}
}
