package repository

import (
	"context"
	"errors"
	"testing"
	"time"
)

// retainDatabase puts a database in the state that a delete left it in before
// deletes were immediate.
func retainDatabase(t *testing.T, store *Store, serviceID string) {
	t.Helper()
	now := time.Now().UTC()
	if _, err := store.db.Exec(`
		UPDATE database_instances SET docker_container_id='',desired_state='deleted',status='deleted',deleted_at=?,purge_after=?
		WHERE service_id=?`, now.Format(time.RFC3339Nano), now.Add(7*24*time.Hour).Format(time.RFC3339Nano), serviceID); err != nil {
		t.Fatal(err)
	}
}

func runningDatabase(t *testing.T, store *Store, alias string) CreatedDatabaseService {
	t.Helper()
	ctx := context.Background()
	created := newDatabaseOperationFixture(t, store, alias)
	if _, err := store.UpdateDatabaseOperation(ctx, created.Operations[0].ID, "success", "ready", 100, "", ""); err != nil {
		t.Fatal(err)
	}
	if _, err := store.UpdateDatabaseInstanceState(ctx, created.Instances[0].ID, UpdateDatabaseInstanceStateInput{DockerContainerID: "container", DesiredState: "running", Status: "healthy"}); err != nil {
		t.Fatal(err)
	}
	return created
}

func TestDatabaseDeletionBlocksNewWorkAndKeepsTheContainerID(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	created := runningDatabase(t, store, "blocked")
	waiting, err := store.QueueDatabaseInstanceOperation(ctx, created.Instances[0].ID, "restart", "operator")
	if err != nil {
		t.Fatal(err)
	}
	deletion, err := store.QueueDatabaseDeletion(ctx, created.Service.ID, "operator", false, 60)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.QueueDatabaseDeletion(ctx, created.Service.ID, "operator", false, 60); !errors.Is(err, ErrDatabaseDeleteInProgress) {
		t.Fatalf("a second delete was accepted: %v", err)
	}
	instances, err := store.BeginDatabaseServiceDeletion(ctx, created.Service.ID, deletion.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(instances) != 1 || instances[0].DockerContainerID != "container" || instances[0].DesiredState != "deleted" {
		t.Fatalf("a delete that stops here cannot be tried again: %+v", instances)
	}
	if got, _ := store.GetOperation(ctx, waiting.ID); got.Status != "cancelled" {
		t.Fatalf("waiting work is %q, want cancelled", got.Status)
	}
	if got, _ := store.GetOperation(ctx, deletion.ID); got.Status != "queued" {
		t.Fatalf("the delete cancelled itself: %q", got.Status)
	}
	if _, err := store.QueueDatabaseInstanceOperation(ctx, instances[0].ID, "restart", "operator"); err == nil {
		t.Fatal("work was accepted during the delete")
	}
}

func TestLastBackupNeedsStorageAndAHealthyDatabase(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	created := runningDatabase(t, store, "last")
	refused := func(why string) {
		t.Helper()
		if _, err := store.QueueDatabaseDeletion(ctx, created.Service.ID, "operator", true, 60); !errors.Is(err, ErrDatabaseLastBackupUnavailable) {
			t.Fatalf("%s: err = %v", why, err)
		}
	}
	refused("no storage")
	destination, err := store.CreateBackupDestination(ctx, CreateBackupDestinationInput{Name: "R2", Provider: "r2", Endpoint: "https://r2.example.com", Region: "auto", Bucket: "backups", AccessKeyCT: []byte("a"), SecretKeyCT: []byte("s")})
	if err != nil {
		t.Fatal(err)
	}
	setState := func(desired, status string) {
		t.Helper()
		if _, err := store.UpdateDatabaseInstanceState(ctx, created.Instances[0].ID, UpdateDatabaseInstanceStateInput{DesiredState: desired, Status: status}); err != nil {
			t.Fatal(err)
		}
	}
	setState("stopped", "stopped")
	refused("stopped database")
	var operations int
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM database_operations WHERE status='queued'`).Scan(&operations); err != nil || operations != 0 {
		t.Fatalf("a refused delete left %d jobs, err=%v", operations, err)
	}

	setState("running", "healthy")
	deletion, err := store.QueueDatabaseDeletion(ctx, created.Service.ID, "operator", true, 60)
	if err != nil {
		t.Fatal(err)
	}
	backups, err := store.ListLastDatabaseBackups(ctx, deletion.ID)
	if err != nil || len(backups) != 1 {
		t.Fatalf("last backups=%d err=%v", len(backups), err)
	}
	if left := time.Until(backups[0].ExpiresAt); backups[0].DestinationID != destination.ID || left < 29*24*time.Hour {
		t.Fatalf("the last backup is not kept for 30 days: %+v", backups[0])
	}
}

func TestBackupsOutliveTheirDatabaseWithItsNames(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	created := runningDatabase(t, store, "outlived")
	destination, err := store.CreateBackupDestination(ctx, CreateBackupDestinationInput{Name: "R2", Provider: "r2", Endpoint: "https://r2.example.com", Region: "auto", Bucket: "backups", AccessKeyCT: []byte("a"), SecretKeyCT: []byte("s")})
	if err != nil {
		t.Fatal(err)
	}
	backup, _, err := store.QueueDatabaseBackup(ctx, created.Instances[0].ID, destination.ID, "manual", "operator", 30, 60)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.MarkDatabaseBackupRunning(ctx, backup.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CompleteDatabaseBackup(ctx, backup.ID, CompleteDatabaseBackupInput{Status: "success", ObjectKey: "key", ArchiveFormat: "custom", Checksum: "sum", CompressedSize: 1, EncryptionAlgorithm: "aead", EncryptedDataKey: []byte("key")}); err != nil {
		t.Fatal(err)
	}
	if listed, err := store.ListDeletedDatabaseBackups(ctx); err != nil || len(listed) != 0 {
		t.Fatalf("a database that exists is listed as deleted: %+v err=%v", listed, err)
	}
	if err := store.RemoveDatabaseServiceRecords(ctx, created.Service.ID); err == nil {
		t.Fatal("a running database was forgotten")
	}
	if _, err := store.BeginDatabaseServiceDeletion(ctx, created.Service.ID, ""); err != nil {
		// The backup's own job is still marked as queued here, so it is cancelled.
		t.Fatal(err)
	}
	if err := store.RemoveDatabaseServiceRecords(ctx, created.Service.ID); err != nil {
		t.Fatal(err)
	}
	listed, err := store.ListDeletedDatabaseBackups(ctx)
	if err != nil || len(listed) != 1 {
		t.Fatalf("backups=%d err=%v", len(listed), err)
	}
	if got := listed[0]; got.ServiceName != "outlived" || got.ApplicationName != "Attempts" || got.EnvironmentName == "" || got.ApplicationID != created.Service.ApplicationID || got.EnvironmentID != created.Instances[0].EnvironmentID {
		t.Fatalf("nobody can tell what this backup was: %+v", got)
	}
	if _, err := store.GetService(ctx, created.Service.ID); !errors.Is(err, ErrServiceNotFound) {
		t.Fatalf("the service is still there: %v", err)
	}
}
