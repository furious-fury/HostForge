package services

import (
	"context"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/crypto/envcrypt"
	"github.com/furious-fury/HostForge/internal/dockertest"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/workers"
)

func deletableDatabase(t *testing.T) (*repository.Store, repository.CreatedDatabaseService) {
	t.Helper()
	ctx := context.Background()
	store, created := newHandlerTestFixture(t, "orders-production-ab12cd34")
	if _, err := store.CreateBackupDestination(ctx, repository.CreateBackupDestinationInput{Name: "R2", Provider: "r2", Endpoint: "https://r2.example.com", Region: "auto", Bucket: "backups", AccessKeyCT: []byte("a"), SecretKeyCT: []byte("s")}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.UpdateDatabaseOperation(ctx, created.Operations[0].ID, "success", "ready", 100, "", ""); err != nil {
		t.Fatal(err)
	}
	if _, err := store.UpdateDatabaseInstanceState(ctx, created.Instances[0].ID, repository.UpdateDatabaseInstanceStateInput{DockerContainerID: "container", DesiredState: "running", Status: "healthy"}); err != nil {
		t.Fatal(err)
	}
	return store, created
}

// Nothing may be touched until the last backup is safe, and a backup that
// failed must stop the delete.
func TestDeleteWaitsForTheLastBackup(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	for outcome, wantCode := range map[string]string{"success": "", "failed": "database_last_backup_failed"} {
		t.Run(outcome, func(t *testing.T) {
			store, created := deletableDatabase(t)
			queued, err := store.QueueDatabaseDeletion(ctx, created.Service.ID, "operator", true, 60)
			if err != nil {
				t.Fatal(err)
			}
			operation, err := store.GetOperation(ctx, queued.ID)
			if err != nil {
				t.Fatal(err)
			}
			handler := &databaseDeleteHandler{databaseOperationHandler{store: store}}
			if wait, err := handler.Ready(ctx, operation); err != nil || wait == 0 {
				t.Fatalf("the delete did not wait: wait=%s err=%v", wait, err)
			}

			backups, err := store.ListLastDatabaseBackups(ctx, queued.ID)
			if err != nil || len(backups) != 1 {
				t.Fatalf("last backups=%d err=%v", len(backups), err)
			}
			if err := store.MarkDatabaseBackupRunning(ctx, backups[0].ID); err != nil {
				t.Fatal(err)
			}
			if _, err := store.CompleteDatabaseBackup(ctx, backups[0].ID, repository.CompleteDatabaseBackupInput{Status: outcome, ObjectKey: "key", ArchiveFormat: "custom", Checksum: "sum", CompressedSize: 1, EncryptionAlgorithm: "aead", EncryptedDataKey: []byte("key"), ErrorCode: "x", ErrorMessage: "no space"}); err != nil {
				t.Fatal(err)
			}
			wait, err := handler.Ready(ctx, operation)
			code := ""
			if handlerErr, ok := err.(*workers.HandlerError); ok {
				code = handlerErr.Code
			}
			if wait != 0 || code != wantCode {
				t.Fatalf("wait=%s code=%q err=%v, want code %q", wait, code, err, wantCode)
			}
			instance, err := store.GetDatabaseInstance(ctx, created.Instances[0].ID)
			if err != nil || instance.Status != "healthy" || instance.DesiredState != "running" {
				t.Fatalf("the database changed before its delete: %+v err=%v", instance, err)
			}
		})
	}
}

func TestAppsThatUseDatabaseFindsItsAddressInAnyProject(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	store, created := deletableDatabase(t)
	sealer := newWorkerTestSealer(t)
	project, err := store.CreateApplication(ctx, "Shop", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := store.ListApplicationEnvironments(ctx, project.ID)
	if err != nil {
		t.Fatal(err)
	}
	set := func(name, serviceID, value string) string {
		t.Helper()
		if name != "" {
			app, err := store.CreateService(ctx, repository.CreateServiceInput{ApplicationID: project.ID, Name: name, RepoURL: "https://github.com/acme/" + name + ".git", InternalPort: 3000, HealthCheckPath: "/"})
			if err != nil {
				t.Fatal(err)
			}
			serviceID = app.ID
		}
		sealed, err := sealer.Seal([]byte(value))
		if err != nil {
			t.Fatal(err)
		}
		key := "DATABASE_URL"
		if serviceID == "" {
			key = "SHARED_URL"
		}
		if _, err := store.UpsertEnvironmentVariable(ctx, project.ID, environments[0].ID, serviceID, key, sealed, "last"); err != nil {
			t.Fatal(err)
		}
		return serviceID
	}
	const address = "postgresql://user:secret@orders-production-ab12cd34:5432/app"
	api := set("api", "", address)
	set("web", "", "postgresql://user:secret@other-production-ffffffff:5432/app")

	names := func() (out []string) {
		t.Helper()
		users, err := AppsThatUseDatabase(ctx, store, sealer, created.Service.ID)
		if err != nil {
			t.Fatal(err)
		}
		for _, user := range users {
			out = append(out, user.ApplicationName+"/"+user.ServiceName+"/"+user.EnvironmentName)
		}
		return out
	}
	if got := names(); len(got) != 1 || got[0] != "Shop/api/"+environments[0].Name {
		t.Fatalf("users = %v (api is %s)", got, api)
	}
	// A variable for the whole environment reaches every app in it, once each.
	set("", "", address)
	if got := names(); len(got) != 2 {
		t.Fatalf("users with a shared variable = %v", got)
	}
}

// restoreOfUsedDatabase queues a restore into a running database, and an app
// that has its address.
func restoreOfUsedDatabase(t *testing.T) (*repository.Store, *envcrypt.Sealer, repository.DatabaseOperation, DeployTarget) {
	t.Helper()
	ctx := t.Context()
	store, created := deletableDatabase(t)
	sealer := newWorkerTestSealer(t)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	places, err := store.ListBackupDestinations(ctx)
	must(err)
	finished := func(kind string) string {
		t.Helper()
		backup, _, err := store.QueueDatabaseBackup(ctx, created.Instances[0].ID, places[0].ID, kind, "operator", 30, 60)
		must(err)
		_, err = store.CompleteDatabaseBackup(ctx, backup.ID, repository.CompleteDatabaseBackupInput{Status: "success", ObjectKey: "k", ArchiveFormat: "custom", Checksum: "c", CompressedSize: 1, EncryptionAlgorithm: "aead", EncryptedDataKey: []byte("k")})
		must(err)
		return backup.ID
	}
	restore, err := store.QueueDatabaseRestore(ctx, finished("manual"), created.Instances[0].ID, finished("safety"), "replace_current", "operator", 60)
	must(err)

	project, err := store.CreateApplication(ctx, "Shop", "")
	must(err)
	environments, err := store.ListApplicationEnvironments(ctx, project.ID)
	must(err)
	app, err := store.CreateService(ctx, repository.CreateServiceInput{ApplicationID: project.ID, Name: "api", RepoURL: "https://github.com/acme/api.git", InternalPort: 3000, InitialEnvironmentID: environments[0].ID, InitialBranch: "main"})
	must(err)
	value, err := sealer.Seal([]byte("postgresql://user:secret@orders-production-ab12cd34:5432/app"))
	must(err)
	_, err = store.UpsertEnvironmentVariable(ctx, project.ID, environments[0].ID, app.ID, "DATABASE_URL", value, "last")
	must(err)
	target, err := ResolveDeployTarget(ctx, store, app.ID, environments[0].ID)
	must(err)
	return store, sealer, restore, target
}

// A deploy that waits for the restore must not hold up the restore, and one
// that already runs must not be overtaken.
func TestDeploysAndRestoresOfTheirDatabaseTakeTurns(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	store, sealer, restore, app := restoreOfUsedDatabase(t)
	job, err := PrepareServiceDeploy(ctx, &config.Config{DataDir: t.TempDir()}, store, app, "manual", "operator", "", "")
	if err != nil {
		t.Fatal(err)
	}
	deploys := &deployOperationHandler{log: discardLogger(), store: store, sealer: sealer}
	restores := newTestHandler(t, store, "restore")
	restores.sealer = sealer
	waits := func(handler workers.ReadinessChecker, id string) bool {
		t.Helper()
		wait, err := handler.Ready(ctx, workers.Operation{ID: id})
		if err != nil {
			t.Fatal(err)
		}
		return wait > 0
	}
	// A restore of the files of the app starts the app at its end.
	files := (&FileBackups{store: store, sealer: sealer}).RestoreHandler().(workers.ReadinessChecker)
	if wait, err := files.Ready(ctx, workers.Operation{ServiceID: app.Service.ID, EnvironmentID: app.Environment.ID}); err != nil || wait == 0 {
		t.Fatalf("a restore of files does not wait: %s, %v", wait, err)
	}
	if wait, err := files.Ready(ctx, workers.Operation{ServiceID: "another-app", EnvironmentID: app.Environment.ID}); err != nil || wait != 0 {
		t.Fatalf("a restore of the files of another app waits: %s, %v", wait, err)
	}
	if !waits(deploys, job.Deployment.ID) || waits(restores, restore.ID) {
		t.Fatal("a queued deploy must wait, and its restore must not")
	}
	if err := store.UpdateDeploymentStatus(ctx, job.Deployment.ID, "BUILDING", ""); err != nil {
		t.Fatal(err)
	}
	if !waits(restores, restore.ID) {
		t.Fatal("the restore does not wait for a running deploy")
	}
	if _, err := store.UpdateDatabaseOperation(ctx, restore.ID, "success", "restore_complete", 100, "", ""); err != nil {
		t.Fatal(err)
	}
	if waits(deploys, job.Deployment.ID) {
		t.Fatal("the deploy waits for a restore that is over")
	}
}

// A job can start between the request for a restore and the restore itself. The
// restore then ends before it touches Docker, so its client is nil here.
func TestRestoreDoesNotStartDuringAJob(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	store, sealer, restore, app := restoreOfUsedDatabase(t)
	job, err := store.SaveScheduledJob(ctx, repository.ScheduledJob{ServiceID: app.Service.ID, EnvironmentID: app.Environment.ID, Name: "a", Command: "a", Schedule: "0 3 * * *", Timezone: "UTC", TimeoutMinutes: 5, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.QueueScheduledJobRun(ctx, job, "manual", "operator"); err != nil {
		t.Fatal(err)
	}

	code := ""
	processDatabaseRestore(ctx, nil, store, sealer, nil, restore, func(failed string, _ error) { code = failed })
	if code != "database_restore_job_runs" {
		t.Fatalf("code = %q", code)
	}
}

// A restore stops the apps that use the database, and starts exactly those
// again.
func TestStopDatabaseConsumers(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	store, created := deletableDatabase(t)
	sealer := newWorkerTestSealer(t)
	project, err := store.CreateApplication(ctx, "Shop", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := store.ListApplicationEnvironments(ctx, project.ID)
	if err != nil {
		t.Fatal(err)
	}
	environment := environments[0].ID
	add := func(name, address, desiredState string) {
		t.Helper()
		app, err := store.CreateService(ctx, repository.CreateServiceInput{ApplicationID: project.ID, Name: name, RepoURL: "https://github.com/acme/" + name + ".git", InternalPort: 3000, HealthCheckPath: "/", InitialEnvironmentID: environment, InitialBranch: "main"})
		if err != nil {
			t.Fatal(err)
		}
		value, err := sealer.Seal([]byte(address))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := store.UpsertEnvironmentVariable(ctx, project.ID, environment, app.ID, "DATABASE_URL", value, "last"); err != nil {
			t.Fatal(err)
		}
		deployment, err := store.CreateServiceDeployment(ctx, repository.CreateServiceDeploymentInput{ServiceID: app.ID, EnvironmentID: environment})
		if err != nil {
			t.Fatal(err)
		}
		if err := store.UpdateDeploymentStatus(ctx, deployment.ID, "SUCCESS", ""); err != nil {
			t.Fatal(err)
		}
		if _, err := store.AttachContainer(ctx, repository.AttachContainerInput{DeploymentID: deployment.ID, DockerContainerID: name, InternalPort: 3000, HostPort: 18080, Status: "RUNNING"}); err != nil {
			t.Fatal(err)
		}
		if err := store.ActivateServiceDeployment(ctx, app.ID, environment, deployment.ID); err != nil {
			t.Fatal(err)
		}
		if err := store.SetServiceDesiredState(ctx, app.ID, environment, desiredState); err != nil {
			t.Fatal(err)
		}
	}
	const address = "postgresql://user:secret@orders-production-ab12cd34:5432/app"
	add("runs", address, "running")
	add("stopped-by-operator", address, "stopped")
	add("other-database", "postgresql://user:secret@other-production-ffffffff:5432/app", "running")
	add("container-is-gone", address, "running")

	var calls []string
	client := dockertest.NewClient(t, func(request *http.Request) (*http.Response, error) {
		_, call, _ := strings.Cut(request.URL.Path, "/containers/")
		calls = append(calls, call)
		if strings.HasPrefix(call, "container-is-gone/") {
			return dockertest.Response(request, http.StatusNotFound, `{"message":"no such container"}`), nil
		}
		return dockertest.Response(request, http.StatusNoContent, ""), nil
	})
	apps, err := AppsThatUseDatabase(ctx, store, sealer, created.Service.ID)
	if err != nil {
		t.Fatal(err)
	}
	stopped, err := stopDatabaseConsumers(ctx, store, client, apps)
	if err != nil {
		t.Fatal(err)
	}
	restartDatabaseConsumers(ctx, client, stopped)
	slices.Sort(calls)
	if want := []string{"container-is-gone/stop", "runs/start", "runs/stop"}; !slices.Equal(calls, want) {
		t.Errorf("calls = %v, want %v", calls, want)
	}
}
