package repository

import (
	"context"
	"testing"
)

func TestPlatformEventFiltersAndCursorPagination(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	application, err := store.CreateApplication(ctx, "Events", "")
	if err != nil {
		t.Fatal(err)
	}
	for _, eventType := range []string{"application", "domain", "deployment"} {
		if err := store.RecordPlatformEvent(ctx, PlatformEventInput{ApplicationID: application.ID, EventType: eventType, Message: eventType}); err != nil {
			t.Fatal(err)
		}
	}
	first, cursor, err := store.ListPlatformEventsFiltered(ctx, PlatformEventFilter{ApplicationID: application.ID, Limit: 2})
	if err != nil || len(first) != 2 || cursor == 0 {
		t.Fatalf("first=%+v cursor=%d err=%v", first, cursor, err)
	}
	second, next, err := store.ListPlatformEventsFiltered(ctx, PlatformEventFilter{ApplicationID: application.ID, Cursor: cursor, Limit: 2})
	if err != nil || len(second) != 1 || next != 0 || second[0].ID >= cursor {
		t.Fatalf("second=%+v next=%d err=%v", second, next, err)
	}
	filtered, _, err := store.ListPlatformEventsFiltered(ctx, PlatformEventFilter{ApplicationID: application.ID, EventType: "domain", Limit: 10})
	if err != nil || len(filtered) != 1 || filtered[0].EventType != "domain" {
		t.Fatalf("filtered=%+v err=%v", filtered, err)
	}
}

// Deployment status events build their message in SQL. SQLite's `+` is
// arithmetic, not concatenation, so `'Deployment '+lower(?)` coerces both
// operands to numbers and evaluates to 0 for every status. The activity feed
// renders that message directly, so every deployment event read "0".
func TestDeploymentEventMessagesAreConcatenated(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	app, err := store.CreateApplication(ctx, "Concat", "")
	if err != nil {
		t.Fatal(err)
	}
	envs, err := store.ListApplicationEnvironments(ctx, app.ID)
	if err != nil {
		t.Fatal(err)
	}
	service, err := store.CreateService(ctx, CreateServiceInput{ApplicationID: app.ID, Name: "api", RepoURL: "https://github.com/acme/concat.git", InternalPort: 3000})
	if err != nil {
		t.Fatal(err)
	}
	deployment, err := store.CreateServiceDeployment(ctx, CreateServiceDeploymentInput{ServiceID: service.ID, EnvironmentID: envs[0].ID})
	if err != nil {
		t.Fatal(err)
	}

	// RecordDeploymentEvent and UpdateDeploymentStatus each build the message
	// with their own copy of the expression, so both need covering.
	if err := store.RecordDeploymentEvent(ctx, deployment.ID, "BUILDING", ""); err != nil {
		t.Fatal(err)
	}
	if err := store.UpdateDeploymentStatus(ctx, deployment.ID, "SUCCESS", ""); err != nil {
		t.Fatal(err)
	}

	events, _, err := store.ListPlatformEventsFiltered(ctx, PlatformEventFilter{ApplicationID: app.ID, EventType: "deployment", Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]bool{}
	for _, e := range events {
		got[e.Message] = true
	}
	for _, want := range []string{"Deployment building", "Deployment success"} {
		if !got[want] {
			t.Errorf("missing event message %q; got %v", want, keysOf(got))
		}
	}
}

func keysOf(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	return out
}

// The activity list leaves out deploys and work that only waits, and it still
// names a project and a service after they are deleted.
func TestActivityEventsHaveNamesGroupsAndResults(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	instance := createGatewayTestInstance(t, store)
	service, err := store.GetService(ctx, instance.ServiceID)
	if err != nil {
		t.Fatal(err)
	}
	operation, err := store.QueueDatabaseInstanceOperation(ctx, instance.ID, "restart", "operator")
	if err != nil {
		// The first job must end before another one can start.
		jobs, listErr := store.ListDatabaseOperations(ctx, service.ID, 1)
		if listErr != nil || len(jobs) != 1 {
			t.Fatalf("jobs=%+v err=%v (queue: %v)", jobs, listErr, err)
		}
		operation = jobs[0]
	}
	if _, err := store.UpdateDatabaseOperation(ctx, operation.ID, "failed", "failed", 10, "database_disk_pressure", "no space"); err != nil {
		t.Fatal(err)
	}
	for _, event := range []PlatformEventInput{
		{ApplicationID: "gone", EventType: "application", Status: "created", Message: "Project created", Detail: "Old shop"},
		{ApplicationID: "gone", ServiceID: "gone-db", EventType: "database", Status: "deleted", Message: "Database deleted", Detail: "old-db"},
		{ApplicationID: service.ApplicationID, ServiceID: service.ID, EventType: "deployment", Status: "FAILED", Message: "Deployment failed"},
		{ApplicationID: service.ApplicationID, ServiceID: service.ID, EventType: "database", Status: "queued", Message: "Database restart queued"},
		{ApplicationID: service.ApplicationID, ServiceID: service.ID, EnvironmentID: instance.EnvironmentID, EventType: "database_operation", Status: "failed", Message: "Database restart failed", Detail: operation.ID},
		{ApplicationID: service.ApplicationID, ServiceID: service.ID, EnvironmentID: instance.EnvironmentID, EventType: "database_operation", Status: "success", Message: "Database backup success"},
		{ApplicationID: service.ApplicationID, ServiceID: service.ID, EventType: "database_operation", Status: "success", Message: "Database restore deleted success"},
	} {
		if err := store.RecordPlatformEvent(ctx, event); err != nil {
			t.Fatal(err)
		}
	}
	list := func(filter PlatformEventFilter) []ListedPlatformEvent {
		t.Helper()
		filter.ActivityOnly = true
		events, _, err := store.ListPlatformEventsFiltered(ctx, filter)
		if err != nil {
			t.Fatal(err)
		}
		return events
	}

	all := list(PlatformEventFilter{})
	if len(all) != 5 {
		t.Fatalf("events=%+v", all)
	}
	if deleted := all[3]; deleted.ApplicationName != "Old shop" || deleted.ServiceName != "old-db" || deleted.ServiceType != "" || !deleted.ApplicationDeleted {
		t.Fatalf("deleted=%+v", deleted)
	}
	failed := list(PlatformEventFilter{Result: "failed"})
	if len(failed) != 1 || failed[0].ErrorCode != "database_disk_pressure" || failed[0].ServiceName != "postgres" || failed[0].ServiceType != "database" || failed[0].EnvironmentName == "" || failed[0].ApplicationDeleted {
		t.Fatalf("failed=%+v", failed)
	}
	if ok := list(PlatformEventFilter{Result: "ok"}); len(ok) != 4 {
		t.Fatalf("ok=%+v", ok)
	}
	if backups := list(PlatformEventFilter{Group: "backups"}); len(backups) != 1 || backups[0].Message != "Database backup success" {
		t.Fatalf("backups=%+v", backups)
	}
	if databases := list(PlatformEventFilter{Group: "databases"}); len(databases) != 3 {
		t.Fatalf("databases=%+v", databases)
	}
	if projects := list(PlatformEventFilter{Group: "projects"}); len(projects) != 1 {
		t.Fatalf("projects=%+v", projects)
	}
}
