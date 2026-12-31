//go:build e2e

package services_test

import (
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/crypto/envcrypt"
	"github.com/furious-fury/HostForge/internal/database"
	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/services"
	"github.com/furious-fury/HostForge/internal/workers"
)

// TestDatabaseDeleteEndToEnd deletes a real database. A last backup that fails
// must leave it running. After a good one its container and volume are gone at
// once, and the backup still makes a new database with the same data. Then the
// backup goes into that running database.
func TestDatabaseDeleteEndToEnd(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	dir := t.TempDir()
	cfg, err := config.Load(filepath.Join(dir, "data"))
	if err != nil {
		t.Fatal(err)
	}
	client, err := docker.NewClient(ctx)
	if err != nil {
		t.Fatalf("docker is required: %v", err)
	}
	db, err := database.OpenSQLite(ctx, filepath.Join(dir, "hostforge.db"))
	if err != nil {
		t.Fatal(err)
	}
	store := repository.New(db)
	sealer, err := envcrypt.NewFromBase64Key(base64.StdEncoding.EncodeToString(make([]byte, 32)))
	if err != nil {
		t.Fatal(err)
	}
	app, err := store.CreateApplication(ctx, "Delete E2E", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := store.ListApplicationEnvironments(ctx, app.ID)
	if err != nil {
		t.Fatal(err)
	}

	log := slog.New(slog.NewTextHandler(os.Stdout, nil))
	jobs, err := workers.New(workers.Config{Log: log, Store: store, Concurrency: 2, PollInterval: 100 * time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	if err := jobs.Register(services.NewDatabaseOperationHandlers(log, store, sealer, client, cfg.DataDir, 1<<30, cfg, nil)...); err != nil {
		t.Fatal(err)
	}
	if err := jobs.Start(ctx); err != nil {
		t.Fatal(err)
	}
	var made []repository.DatabaseInstance
	t.Cleanup(func() {
		cancel()
		_ = jobs.Wait(context.Background())
		for _, instance := range made {
			_ = exec.Command("docker", "rm", "-fv", "hostforge-db-"+instance.ID[:12]).Run()
			_ = exec.Command("docker", "volume", "rm", instance.VolumeName).Run()
		}
		_ = exec.Command("docker", "network", "rm", docker.EnvironmentNetworkName(environments[0].ID)).Run()
		_ = client.Close()
		_ = db.Close()
	})

	healthy := func(id string) {
		t.Helper()
		waitUntil(t, "the database", func() error {
			current, err := store.GetDatabaseInstance(ctx, id)
			if err == nil && current.Status != "healthy" {
				err = fmt.Errorf("database is %s: %s", current.Status, current.HealthMessage)
			}
			return err
		})
	}
	ends := func(id string) repository.Operation {
		t.Helper()
		var operation repository.Operation
		waitUntil(t, "the job to end", func() (err error) {
			operation, err = store.GetOperation(ctx, id)
			if err == nil && (operation.Status == "queued" || operation.Status == "running") {
				err = fmt.Errorf("it is %s: %s", operation.Status, operation.ProgressStep)
			}
			return err
		})
		return operation
	}
	query := func(instance repository.DatabaseInstance, sql string) string {
		t.Helper()
		credential, err := store.GetDatabaseCredentialSealed(ctx, instance.ID)
		if err != nil {
			t.Fatal(err)
		}
		out, err := exec.Command("docker", "exec", "hostforge-db-"+instance.ID[:12], "psql", "-U", credential.Username, "-d", credential.DatabaseName, "-qtAc", sql).CombinedOutput()
		if err != nil {
			t.Fatalf("%s: %v\n%s", sql, err, out)
		}
		return strings.TrimSpace(string(out))
	}

	created, err := services.PrepareManagedDatabase(ctx, store, sealer, services.CreateManagedDatabaseInput{
		ApplicationID: app.ID, Name: "orders", Engine: "postgresql", Version: "18",
		EnvironmentIDs: []string{environments[0].ID}, ResourcePreset: "development", Actor: "e2e",
	})
	if err != nil {
		t.Fatal(err)
	}
	instance := created.Instances[0]
	made = append(made, instance)
	healthy(instance.ID)
	query(instance, "CREATE TABLE orders(note text); INSERT INTO orders VALUES ('still here')")

	storage := &fakeStorage{objects: map[string][]byte{}}
	endpoint := httptest.NewServer(storage)
	t.Cleanup(endpoint.Close)
	seal := func(value string) []byte {
		t.Helper()
		sealed, err := sealer.Seal([]byte(value))
		if err != nil {
			t.Fatal(err)
		}
		return sealed
	}
	if _, err := store.CreateBackupDestination(ctx, repository.CreateBackupDestinationInput{
		Name: "Fake", Provider: "s3", Endpoint: endpoint.URL, Region: "us-east-1", Bucket: "backups", PathStyle: true,
		AccessKeyCT: seal("access"), SecretKeyCT: seal("secret"),
	}); err != nil {
		t.Fatal(err)
	}

	storage.broken.Store(true)
	deletion, err := store.QueueDatabaseDeletion(ctx, created.Service.ID, "e2e", true, 60)
	if err != nil {
		t.Fatal(err)
	}
	if got := ends(deletion.ID); got.Status != "failed" || got.ErrorCode != "database_last_backup_failed" {
		t.Fatalf("delete without its last backup: %s %s", got.Status, got.ErrorCode)
	}
	if got := query(instance, "SELECT note FROM orders"); got != "still here" {
		t.Fatalf("the data after a failed delete = %q", got)
	}

	storage.broken.Store(false)
	deletion, err = store.QueueDatabaseDeletion(ctx, created.Service.ID, "e2e", true, 60)
	if err != nil {
		t.Fatal(err)
	}
	if got := ends(deletion.ID); got.Status != "success" {
		t.Fatalf("delete: %s %s %s", got.Status, got.ErrorCode, got.ErrorMessage)
	}
	if err := exec.Command("docker", "container", "inspect", "hostforge-db-"+instance.ID[:12]).Run(); err == nil {
		t.Fatal("the container is still there")
	}
	if err := exec.Command("docker", "volume", "inspect", instance.VolumeName).Run(); err == nil {
		t.Fatal("the volume still uses the disk")
	}

	backups, err := store.ListDeletedDatabaseBackups(ctx)
	if err != nil || len(backups) != 1 || backups[0].ServiceName != "orders" {
		t.Fatalf("backups of the deleted database = %+v err=%v", backups, err)
	}
	again, err := services.PrepareManagedDatabase(ctx, store, sealer, services.CreateManagedDatabaseInput{
		ApplicationID: app.ID, Name: "orders", Engine: backups[0].Engine, Version: backups[0].EngineVersion,
		EnvironmentIDs: []string{environments[0].ID}, ResourcePreset: "development", Actor: "e2e",
	})
	if err != nil {
		t.Fatal(err)
	}
	made = append(made, again.Instances[0])
	restore, err := store.QueueDatabaseRestore(ctx, backups[0].ID, again.Instances[0].ID, "", "new_service", "e2e", 60)
	if err != nil {
		t.Fatal(err)
	}
	if got := ends(restore.ID); got.Status != "success" {
		t.Fatalf("restore: %s %s %s", got.Status, got.ErrorCode, got.ErrorMessage)
	}
	if got := query(again.Instances[0], "SELECT note FROM orders"); got != "still here" {
		t.Fatalf("the data in the new database = %q", got)
	}

	// Put the backup back into the running database. An app with its address in
	// a variable stops for that, and an app that the operator stopped stays off.
	target := again.Instances[0]
	query(target, "UPDATE orders SET note='changed'")
	appContainer := func(name, desiredState string) func() string {
		t.Helper()
		service, err := store.CreateService(ctx, repository.CreateServiceInput{ApplicationID: app.ID, Name: name, RepoURL: "https://github.com/acme/" + name, InternalPort: 3000, HealthCheckPath: "/", InitialEnvironmentID: environments[0].ID, InitialBranch: "main"})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := store.UpsertEnvironmentVariable(ctx, app.ID, environments[0].ID, service.ID, "DATABASE_URL", seal("postgresql://u:p@"+target.NetworkAlias+":5432/app"), "/app"); err != nil {
			t.Fatal(err)
		}
		out, err := exec.Command("docker", "run", "-d", "--init", "--entrypoint", "sleep", target.ImageRef, "600").Output()
		if err != nil {
			t.Fatal(err)
		}
		id := strings.TrimSpace(string(out))
		t.Cleanup(func() { _ = exec.Command("docker", "rm", "-fv", id).Run() })
		deployment, err := store.CreateServiceDeployment(ctx, repository.CreateServiceDeploymentInput{ServiceID: service.ID, EnvironmentID: environments[0].ID})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := store.AttachContainer(ctx, repository.AttachContainerInput{DeploymentID: deployment.ID, DockerContainerID: id, Status: "RUNNING"}); err != nil {
			t.Fatal(err)
		}
		if err := store.UpdateDeploymentStatus(ctx, deployment.ID, "SUCCESS", ""); err != nil {
			t.Fatal(err)
		}
		if err := store.ActivateServiceDeployment(ctx, service.ID, environments[0].ID, deployment.ID); err != nil {
			t.Fatal(err)
		}
		if desiredState == "stopped" {
			if _, err := services.StopServiceEnvironment(ctx, store, client, service.ID, environments[0].ID); err != nil {
				t.Fatal(err)
			}
		}
		return func() string {
			t.Helper()
			out, err := exec.Command("docker", "inspect", "-f", "{{.State.Running}} {{.State.StartedAt}}", id).Output()
			if err != nil {
				t.Fatal(err)
			}
			return strings.TrimSpace(string(out))
		}
	}
	runs, stopped := appContainer("runs", "running"), appContainer("stopped", "stopped")
	runsBefore, stoppedBefore := runs(), stopped()
	safety, _, err := store.QueueDatabaseBackup(ctx, target.ID, backups[0].DestinationID, "safety", "e2e", 7, 60)
	if err != nil {
		t.Fatal(err)
	}
	if restore, err = store.QueueDatabaseRestore(ctx, backups[0].ID, target.ID, safety.ID, "replace_current", "e2e", 60); err != nil {
		t.Fatal(err)
	}
	if got := ends(restore.ID); got.Status != "success" {
		t.Fatalf("restore into the running database: %s %s %s", got.Status, got.ErrorCode, got.ErrorMessage)
	}
	if got := query(target, "SELECT note FROM orders"); got != "still here" {
		t.Errorf("the data after the restore = %q", got)
	}
	// The apps start right after the job has its result.
	waitUntil(t, "the app to run again", func() error {
		if got := runs(); got == runsBefore || !strings.HasPrefix(got, "true ") {
			return fmt.Errorf("the app is %q, and it was %q before", got, runsBefore)
		}
		return nil
	})
	if got := stopped(); got != stoppedBefore {
		t.Errorf("the stopped app is %q, and it was %q before", got, stoppedBefore)
	}
}

// fakeStorage is the part of S3 that a small backup needs.
type fakeStorage struct {
	broken  atomic.Bool
	mu      sync.Mutex
	objects map[string][]byte
}

func (s *fakeStorage) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	body, _ := io.ReadAll(r.Body)
	if s.broken.Load() {
		http.Error(w, "<Error><Code>AccessDenied</Code><Message>denied</Message></Error>", http.StatusForbidden)
		return
	}
	switch r.Method {
	case http.MethodPut:
		s.objects[r.URL.Path] = body
	case http.MethodGet, http.MethodHead:
		object, ok := s.objects[r.URL.Path]
		if !ok {
			http.Error(w, "<Error><Code>NoSuchKey</Code><Message>missing</Message></Error>", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Length", fmt.Sprint(len(object)))
		_, _ = w.Write(object)
	case http.MethodDelete:
		delete(s.objects, r.URL.Path)
		w.WriteHeader(http.StatusNoContent)
	}
}
