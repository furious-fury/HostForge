package repository

import (
	"context"
	"testing"
	"time"
)

func TestListDatabasesShowsWhatEachDatabaseDoesNow(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	if empty, err := store.ListDatabases(ctx); err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("without databases: %#v err=%v", empty, err)
	}

	busy := runningDatabase(t, store, "busy")
	quiet := runningDatabase(t, store, "quiet")
	gone := runningDatabase(t, store, "gone")
	retainDatabase(t, store, gone.Service.ID)
	busyID, quietID := busy.Instances[0].ID, quiet.Instances[0].ID

	destination, err := store.CreateBackupDestination(ctx, CreateBackupDestinationInput{Name: "R2", Provider: "r2", Endpoint: "https://r2.example.com", Region: "auto", Bucket: "backups", AccessKeyCT: []byte("a"), SecretKeyCT: []byte("s")})
	if err != nil {
		t.Fatal(err)
	}
	setPolicy := func(instanceID string, enabled bool) {
		t.Helper()
		if _, err := store.UpsertDatabaseBackupPolicy(ctx, instanceID, destination.ID, enabled, "0 2 * * *", "UTC", 30, time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	setPolicy(busyID, true)
	if _, err := store.db.Exec(`UPDATE database_backup_policies SET next_scheduled_at=?`, "2026-01-03T02:00:00Z"); err != nil {
		t.Fatal(err)
	}
	setPolicy(quietID, false)
	for _, item := range []struct{ status, created string }{{"success", "2026-01-01T02:00:00Z"}, {"failed", "2026-01-02T02:00:00Z"}} {
		backup, _, err := store.QueueDatabaseBackup(ctx, busyID, destination.ID, "manual", "operator", 30, 60)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := store.db.Exec(`UPDATE database_backups SET status=?,created_at=? WHERE id=?`, item.status, item.created, backup.ID); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.db.Exec(`UPDATE database_operations SET status='success'`); err != nil {
		t.Fatal(err)
	}
	if _, err := store.QueueDatabaseInstanceOperation(ctx, busyID, "restart", "operator"); err != nil {
		t.Fatal(err)
	}
	if _, err := store.db.Exec(`UPDATE database_instances SET storage_used_bytes=4096 WHERE id=?`, busyID); err != nil {
		t.Fatal(err)
	}

	list := func() map[string]ListedDatabase {
		t.Helper()
		databases, err := store.ListDatabases(ctx)
		if err != nil {
			t.Fatal(err)
		}
		byID := map[string]ListedDatabase{}
		for _, item := range databases {
			byID[item.InstanceID] = item
		}
		if len(databases) != 2 || len(byID) != 2 {
			t.Fatalf("want the two databases that are left, once each: %+v", databases)
		}
		return byID
	}

	got := list()[busyID]
	if got.ServiceName != "busy" || got.Engine != "postgresql" || got.EngineVersion != "18" || got.ApplicationName != "Attempts" || got.EnvironmentName != "Production" {
		t.Errorf("wrong names: %+v", got)
	}
	if got.ServiceID != busy.Service.ID || got.EnvironmentID != busy.Instances[0].EnvironmentID || got.ApplicationID == "" {
		t.Errorf("wrong ids: %+v", got)
	}
	if got.Status != "starting" || got.DesiredState != "running" || got.StorageUsedBytes != 4096 || got.CreatedAt.IsZero() || got.CurrentOperation != "restart" {
		t.Errorf("wrong state: %+v", got)
	}
	if got.LastBackup == nil || got.LastBackup.Status != "failed" || got.LastBackup.CreatedAt.Day() != 2 {
		t.Errorf("the last backup is not the newest one: %+v", got.LastBackup)
	}
	if got.BackupSchedule != "0 2 * * *" {
		t.Errorf("schedule = %q", got.BackupSchedule)
	}
	if got.BackupTimezone != "UTC" || got.BackupDestination != "R2" || got.NextBackupAt == nil || got.NextBackupAt.Day() != 3 {
		t.Errorf("wrong next backup: %+v", got)
	}
	if got := list()[quietID]; got.LastBackup != nil || got.BackupSchedule != "" || got.BackupDestination != "" || got.NextBackupAt != nil || got.CurrentOperation != "" || got.OutsideAccess {
		t.Errorf("a quiet database has extras: %+v", got)
	}

	// A delete is for the whole service and says more than a restart.
	if _, err := store.QueueDatabaseDeletion(ctx, busy.Service.ID, "operator", false, 60); err != nil {
		t.Fatal(err)
	}
	if got := list()[busyID]; got.CurrentOperation != "delete" {
		t.Errorf("current operation = %q, want delete", got.CurrentOperation)
	}
}

func TestListDatabasesShowsOutsideAccess(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	instance := createGatewayTestInstance(t, store)
	if _, err := store.EnsureDatabaseGatewayEndpoint(ctx, "postgresql", "postgres.apps.example.test", DefaultGatewayPort, "pgbouncer@sha256:test", "1.25.2"); err != nil {
		t.Fatal(err)
	}
	connection, _, err := store.CreateDatabaseExternalConnection(ctx, instance.ID, CreateExternalConnectionInput{Name: "Outside", PermissionProfile: "read_write", CIDRs: []string{"203.0.113.9/32"}, Actor: "operator"})
	if err != nil {
		t.Fatal(err)
	}
	for _, step := range []struct {
		status string
		want   bool
	}{{"pending", false}, {"active", true}, {"revoked", false}} {
		if _, err := store.db.Exec(`UPDATE database_external_connections SET status=? WHERE id=?`, step.status, connection.ID); err != nil {
			t.Fatal(err)
		}
		databases, err := store.ListDatabases(ctx)
		if err != nil || len(databases) != 1 || databases[0].OutsideAccess != step.want {
			t.Fatalf("%s: %+v err=%v", step.status, databases, err)
		}
	}
}
