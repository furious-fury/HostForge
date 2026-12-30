package services

import (
	"context"
	"testing"

	"github.com/furious-fury/HostForge/internal/repository"
)

func TestOutsideAccessWorkRecordsHowItEnded(t *testing.T) {
	store, created := newHandlerTestFixture(t, "events")
	ctx := context.Background()
	if _, err := store.EnsureDatabaseGatewayEndpoint(ctx, "postgresql", "postgres.apps.example.test", repository.DefaultGatewayPort, "pgbouncer@sha256:test", "1.25.2"); err != nil {
		t.Fatal(err)
	}
	_, operation, err := store.CreateDatabaseExternalConnection(ctx, created.Instances[0].ID, repository.CreateExternalConnectionInput{Name: "Outside", PermissionProfile: "read_only", CIDRs: []string{"203.0.113.9/32"}, Actor: "operator"})
	if err != nil {
		t.Fatal(err)
	}
	events := func() []repository.ListedPlatformEvent {
		t.Helper()
		items, err := store.ListPlatformEvents(ctx, "", created.Service.ID, "database_external_access", 10)
		if err != nil {
			t.Fatal(err)
		}
		return items
	}

	recordDatabaseGatewayOperationEvent(ctx, store, operation)
	if waiting := events(); len(waiting) != 0 {
		t.Fatalf("work that did not end was recorded: %+v", waiting)
	}
	if _, err := store.UpdateDatabaseGatewayOperation(ctx, operation.ID, "failed", "failed", 10, "database_gateway_port_in_use", "port in use"); err != nil {
		t.Fatal(err)
	}
	recordDatabaseGatewayOperationEvent(ctx, store, operation)
	items := events()
	if len(items) != 1 || items[0].Message != "Database create connection failed" || items[0].Status != "failed" || items[0].ErrorCode != "database_gateway_port_in_use" || items[0].EnvironmentID != created.Instances[0].EnvironmentID {
		t.Fatalf("events=%+v", items)
	}
}
