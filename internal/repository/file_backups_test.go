package repository

import (
	"errors"
	"slices"
	"testing"
	"time"
)

type fileBackupTest struct {
	*testing.T
	store    *Store
	project  string
	schedule FileBackupSchedule
}

func newFileBackupTest(t *testing.T) *fileBackupTest {
	t.Helper()
	store, ctx := newTestStore(t), t.Context()
	project, err := store.CreateApplication(ctx, "Shop", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := store.ListApplicationEnvironments(ctx, project.ID)
	if err != nil {
		t.Fatal(err)
	}
	service, err := store.CreateService(ctx, CreateServiceInput{ApplicationID: project.ID, Name: "web", RepoURL: "https://github.com/acme/web"})
	if err != nil {
		t.Fatal(err)
	}
	bucket, err := store.CreateBackupDestination(ctx, CreateBackupDestinationInput{Name: "R2", Provider: "s3", Endpoint: "https://s3.example.com", Region: "auto", Bucket: "b", AccessKeyCT: []byte("a"), SecretKeyCT: []byte("s")})
	if err != nil {
		t.Fatal(err)
	}
	test := &fileBackupTest{t, store, project.ID, FileBackupSchedule{ServiceID: service.ID, EnvironmentID: environments[0].ID, DestinationID: bucket.ID, Enabled: true, Schedule: "0 2 * * *", Timezone: "UTC", RetentionDays: 30, NextScheduledAt: time.Now().Add(-time.Minute)}}
	for _, path := range []string{"/data", "/uploads", "files-of-compose"} {
		folder, err := store.AddAppStorage(ctx, service.ID, path)
		if err != nil {
			t.Fatal(err)
		}
		if err := store.SaveAppVolume(ctx, AppVolume{Name: "volume-" + folder.ID, StorageID: folder.ID, EnvironmentID: environments[0].ID}); err != nil {
			t.Fatal(err)
		}
	}
	return test
}

// finish ends the operation too, as the worker does.
func (test *fileBackupTest) finish(backup FileBackup, folders ...string) FileBackup {
	test.Helper()
	ctx := test.Context()
	if err := errors.Join(
		test.store.StartFileBackup(ctx, backup.ID, folders),
		test.store.FinishFileBackup(ctx, backup.ID, FinishedFileBackup{ObjectKey: "key", Checksum: "sum", FilesSize: 9, StoredSize: 5, EncryptedKey: []byte("k")}),
	); err != nil {
		test.Fatal(err)
	}
	if _, err := test.store.db.ExecContext(ctx, `UPDATE operations SET status='success' WHERE id=?`, backup.OperationID); err != nil {
		test.Fatal(err)
	}
	backup, err := test.store.GetFileBackup(ctx, backup.ID)
	if err != nil {
		test.Fatal(err)
	}
	return backup
}

func (test *fileBackupTest) queue() FileBackup {
	test.Helper()
	backup, err := test.store.QueueFileBackup(test.Context(), test.schedule, "manual", "operator")
	if err != nil {
		test.Fatal(err)
	}
	return backup
}

func TestOneFileBackupOrRestoreOfAnAppAtATime(t *testing.T) {
	test := newFileBackupTest(t)
	if err := test.store.SaveFileBackupSchedule(t.Context(), test.schedule); err != nil {
		t.Fatal(err)
	}
	first := test.queue()
	if _, err := test.store.QueueFileBackup(t.Context(), test.schedule, "scheduled", "scheduler"); !errors.Is(err, ErrFileBackupBusy) {
		t.Fatalf("second backup: %v", err)
	}
	if err := test.store.QueueFileRestore(t.Context(), first, "svc", "operator"); !errors.Is(err, ErrFileBackupUnusable) {
		t.Fatalf("restore of a backup that is not done: %v", err)
	}
	first = test.finish(first, "/data", "/uploads")
	if first.Status != "success" || first.FilesSize != 9 || len(first.Folders) != 2 {
		t.Fatalf("backup = %+v", first)
	}
	if err := test.store.QueueFileRestore(t.Context(), first, "svc", "operator"); err != nil {
		t.Fatal(err)
	}
	if err := test.store.QueueFileRestore(t.Context(), first, "svc", "operator"); !errors.Is(err, ErrFileBackupBusy) {
		t.Fatalf("second restore: %v", err)
	}
	// The restore needs its backup, and the one from just before it.
	restore, err := test.store.LastFileRestore(t.Context(), test.schedule.ServiceID, test.schedule.EnvironmentID)
	if err != nil || restore == nil || restore.Status != "queued" || restore.BackupID != first.ID {
		t.Fatalf("restore = %+v, %v", restore, err)
	}
	for _, id := range []string{restore.BackupID, restore.SafetyBackupID} {
		if _, err := test.store.StartFileBackupDeletion(t.Context(), id); !errors.Is(err, ErrFileBackupBusy) {
			t.Errorf("delete during a restore: %v", err)
		}
	}
	if safety, err := test.store.GetFileBackup(t.Context(), restore.SafetyBackupID); err != nil || safety.TriggerKind != "safety" || time.Until(safety.ExpiresAt) < 29*24*time.Hour {
		t.Errorf("safety backup = %+v, %v", safety, err)
	}
}

func TestARestoreStopsRestartsOfTheApp(t *testing.T) {
	test := newFileBackupTest(t)
	backup := test.finish(test.queue(), "/data")
	if err := test.store.QueueFileRestore(t.Context(), backup, "svc", "operator"); err != nil {
		t.Fatal(err)
	}
	if _, err := test.store.ClaimNextOperation(t.Context(), ClaimOptions{Owner: "w", Lease: time.Minute, Kinds: []string{FileRestoreOperationKind}}); err != nil {
		t.Fatal(err)
	}
	if busy, err := test.store.ServiceIsDeploying(t.Context(), test.schedule.ServiceID, test.schedule.EnvironmentID); err != nil || !busy {
		t.Errorf("busy = %v, %v", busy, err)
	}
}

func TestAnInterruptedFileBackupStartsAgain(t *testing.T) {
	test := newFileBackupTest(t)
	backup := test.queue()
	claim := func() {
		t.Helper()
		if _, err := test.store.ClaimNextOperation(t.Context(), ClaimOptions{Owner: "w", Lease: time.Minute}); err != nil {
			t.Fatal(err)
		}
		if err := test.store.StartFileBackup(t.Context(), backup.ID, []string{"/data"}); err != nil {
			t.Fatal(err)
		}
	}
	for range defaultOperationMaxAttempts {
		claim()
		if _, _, err := test.store.RecoverOperations(t.Context(), time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	if got, err := test.store.GetFileBackup(t.Context(), backup.ID); err != nil || got.Status != "failed" {
		t.Errorf("after too many tries: %+v, %v", got, err)
	}
	test.queue()
}

func TestFileBackupsOutliveTheirApp(t *testing.T) {
	test := newFileBackupTest(t)
	ctx := t.Context()
	if err := test.store.SaveFileBackupSchedule(ctx, test.schedule); err != nil {
		t.Fatal(err)
	}
	if due, err := test.store.ListDueFileBackupSchedules(ctx, time.Now()); err != nil || len(due) != 1 {
		t.Fatalf("due = %+v, %v", due, err)
	}
	backup := test.finish(test.queue(), "/data")
	apps, err := test.store.ListAppsWithFiles(ctx)
	if err != nil || len(apps) != 1 || len(apps[0].Volumes) != 2 || apps[0].LastBackup == nil || apps[0].BackupDestination != "R2" {
		t.Fatalf("apps = %+v, %v", apps, err)
	}
	if deleted, err := test.store.ListDeletedAppFileBackups(ctx); err != nil || len(deleted) != 0 {
		t.Fatalf("deleted = %+v, %v", deleted, err)
	}
	if err := test.store.DeleteApplication(ctx, test.project); err != nil {
		t.Fatal(err)
	}
	deleted, err := test.store.ListDeletedAppFileBackups(ctx)
	if err != nil || len(deleted) != 1 || deleted[0].ServiceName != "web" || deleted[0].ApplicationName != "Shop" {
		t.Fatalf("deleted = %+v, %v", deleted, err)
	}
	if due, err := test.store.ListDueFileBackupSchedules(ctx, time.Now()); err != nil || len(due) != 0 {
		t.Errorf("a deleted app has a schedule: %+v, %v", due, err)
	}
	if err := test.store.DeleteBackupDestination(ctx, test.schedule.DestinationID); err == nil {
		t.Error("deleted a bucket that still has a backup")
	}
	if expired, err := test.store.ListExpiredFileBackups(ctx, time.Now().AddDate(0, 0, 29)); err != nil || len(expired) != 0 {
		t.Errorf("expired too early: %+v, %v", expired, err)
	}
	if expired, err := test.store.ListExpiredFileBackups(ctx, time.Now().AddDate(0, 0, 31)); err != nil || len(expired) != 1 {
		t.Errorf("expired = %+v, %v", expired, err)
	}
	if _, err := test.store.StartFileBackupDeletion(ctx, backup.ID); err != nil {
		t.Fatal(err)
	}
	if err := test.store.DeleteFileBackupRecord(ctx, backup.ID); err != nil {
		t.Fatal(err)
	}
	if err := test.store.DeleteBackupDestination(ctx, test.schedule.DestinationID); err != nil {
		t.Errorf("delete an empty bucket: %v", err)
	}
}

func TestTheLastGoodFileBackupDoesNotExpire(t *testing.T) {
	test := newFileBackupTest(t)
	good := test.finish(test.queue(), "/data")
	failed := test.queue()
	if err := errors.Join(
		test.store.StartFileBackup(t.Context(), failed.ID, []string{"/data"}),
		test.store.FailFileBackup(t.Context(), failed.ID, "bucket_unreachable", "no answer"),
	); err != nil {
		t.Fatal(err)
	}
	if _, err := test.store.db.ExecContext(t.Context(), `UPDATE operations SET status='failed' WHERE id=?`, failed.OperationID); err != nil {
		t.Fatal(err)
	}
	expired := func() []string {
		t.Helper()
		backups, err := test.store.ListExpiredFileBackups(t.Context(), time.Now().AddDate(1, 0, 0))
		if err != nil {
			t.Fatal(err)
		}
		ids := []string{}
		for _, backup := range backups {
			ids = append(ids, backup.ID)
		}
		return ids
	}
	if got := expired(); !slices.Equal(got, []string{failed.ID}) {
		t.Errorf("expired = %v, want only the failed one and not %s", got, good.ID)
	}

	// The times have whole seconds.
	if _, err := test.store.db.ExecContext(t.Context(), `UPDATE file_backups SET created_at=? WHERE id=?`, time.Now().Add(-time.Hour).UTC().Format(time.RFC3339), good.ID); err != nil {
		t.Fatal(err)
	}
	newer := test.finish(test.queue(), "/data")
	if got := expired(); !slices.Contains(got, good.ID) || slices.Contains(got, newer.ID) {
		t.Errorf("after a newer good one, expired = %v, want %s and not %s", got, good.ID, newer.ID)
	}
}
