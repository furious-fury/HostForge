//go:build e2e

package services_test

import (
	"context"
	"encoding/base64"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/appfiles"
	"github.com/furious-fury/HostForge/internal/crypto/envcrypt"
	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/services"
	"github.com/furious-fury/HostForge/internal/workers"
)

// TestMain lets the test program copy files in a container, as the HostForge
// program does on a server.
func TestMain(m *testing.M) {
	if len(os.Args) > 1 && os.Args[1] == appfiles.Command {
		os.Exit(appfiles.Main(os.Args[2:]))
	}
	os.Exit(m.Run())
}

func TestFileBackupsEndToEnd(t *testing.T) {
	h := newDeployHarness(t)
	storage := &fakeStorage{objects: map[string][]byte{}}
	endpoint := httptest.NewServer(storage)
	t.Cleanup(endpoint.Close)

	sealer, err := envcrypt.NewFromBase64Key(base64.StdEncoding.EncodeToString(make([]byte, 32)))
	if err != nil {
		t.Fatal(err)
	}
	seal := func(value string) []byte {
		t.Helper()
		sealed, err := sealer.Seal([]byte(value))
		if err != nil {
			t.Fatal(err)
		}
		return sealed
	}
	bucket, err := h.store.CreateBackupDestination(h.ctx, repository.CreateBackupDestinationInput{
		Name: "Fake", Provider: "s3", Endpoint: endpoint.URL, Region: "us-east-1", Bucket: "backups", PathStyle: true,
		AccessKeyCT: seal("access"), SecretKeyCT: seal("secret"),
	})
	if err != nil {
		t.Fatal(err)
	}
	log := slog.New(slog.NewTextHandler(os.Stdout, nil))
	h.cfg.DatabaseMinFreeDiskBytes = 1 << 30
	fileBackups, err := services.NewFileBackups(log, h.cfg, h.store, sealer, h.docker)
	if err != nil {
		t.Fatal(err)
	}
	jobsCtx, stopJobs := context.WithCancel(h.ctx)
	jobs, err := workers.New(workers.Config{Log: log, Store: h.store, Concurrency: 1, PollInterval: 100 * time.Millisecond, SkipRecovery: true})
	if err != nil {
		t.Fatal(err)
	}
	if err := jobs.Register(fileBackups.BackupHandler(), fileBackups.RestoreHandler()); err != nil {
		t.Fatal(err)
	}
	if err := jobs.Start(jobsCtx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { stopJobs(); _ = jobs.Wait(context.Background()) })

	service, environment := h.target.Service.ID, h.target.Environment.ID
	folder, err := h.store.AddAppStorage(h.ctx, service, "/data")
	if err != nil {
		t.Fatal(err)
	}
	volume := "hostforge-app-" + folder.ID + "-" + environment
	t.Cleanup(func() {
		if gone, err := docker.RemoveAppVolume(context.Background(), h.docker, volume); err != nil || !gone {
			t.Errorf("clean up volume: %v %v", gone, err)
		}
	})
	t.Cleanup(h.removeDockerResources)

	h.commitVersion("v1")
	app := h.deploy()
	write := func(note string) {
		t.Helper()
		response, err := http.Post(fmt.Sprintf("http://127.0.0.1:%d/data/note", app.container.HostPort), "text/plain", strings.NewReader(note))
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
	}
	assertNote := func(want string) {
		t.Helper()
		eventually(t, "the note "+want, func() error {
			got, err := getPath(app.container.HostPort, "/data/note")
			if err == nil && got != want {
				err = fmt.Errorf("note = %q", got)
			}
			return err
		})
	}
	inVolume := func(command string) string {
		t.Helper()
		out, err := exec.Command("docker", "run", "--rm", "-v", volume+":/data", "--entrypoint", "sh", app.deployment.ImageRef, "-c", command).CombinedOutput()
		if err != nil {
			t.Fatalf("%s: %v\n%s", command, err, out)
		}
		return strings.TrimSpace(string(out))
	}
	// It changes when the app stops, however short.
	startedAt := func() string {
		t.Helper()
		out, err := exec.Command("docker", "inspect", "-f", "{{.State.Running}} {{.State.StartedAt}}", app.container.DockerContainerID).Output()
		if err != nil || !strings.HasPrefix(string(out), "true ") {
			t.Fatalf("app = %q, %v", out, err)
		}
		return string(out)
	}
	ends := func(id string) repository.Operation {
		t.Helper()
		var operation repository.Operation
		waitUntil(t, "the job to end", func() (err error) {
			operation, err = h.store.GetOperation(h.ctx, id)
			if err == nil && (operation.Status == "queued" || operation.Status == "running") {
				err = fmt.Errorf("it is %s: %s", operation.Status, operation.ProgressStep)
			}
			return err
		})
		return operation
	}
	backUp := func() (repository.FileBackup, repository.Operation) {
		t.Helper()
		backup, err := h.store.QueueFileBackup(h.ctx, repository.FileBackupSchedule{ServiceID: service, EnvironmentID: environment, DestinationID: bucket.ID, RetentionDays: 7}, "manual", "e2e")
		if err != nil {
			t.Fatal(err)
		}
		operation := ends(backup.OperationID)
		if backup, err = h.store.GetFileBackup(h.ctx, backup.ID); err != nil {
			t.Fatal(err)
		}
		return backup, operation
	}
	restore := func(backup repository.FileBackup) (repository.FileRestore, repository.Operation) {
		t.Helper()
		if err := h.store.QueueFileRestore(h.ctx, backup, services.DeployLockKey(service, environment), "e2e"); err != nil {
			t.Fatal(err)
		}
		queued, err := h.store.LastFileRestore(h.ctx, service, environment)
		if err != nil {
			t.Fatal(err)
		}
		operation := ends(queued.OperationID)
		done, err := h.store.GetFileRestore(h.ctx, queued.OperationID)
		if err != nil {
			t.Fatal(err)
		}
		return done, operation
	}

	write("first")
	// The app must find the owner and the mode of its files as they were.
	inVolume("mkdir /data/private && echo secret > /data/private/key && chown 1234:4321 /data/private/key && chmod 400 /data/private/key && ln -s private/key /data/link")
	before := startedAt()
	good, operation := backUp()
	if operation.Status != "success" || good.Status != "success" || good.FilesSize == 0 || len(good.Folders) != 1 {
		t.Fatalf("backup: %+v %s", good, operation.ErrorMessage)
	}
	if startedAt() != before {
		t.Error("the backup stopped the app")
	}
	for key, object := range storage.objects {
		if strings.Contains(string(object), "first") || !strings.Contains(key, "app-files/") {
			t.Errorf("object %s is not encrypted, or in the wrong place", key)
		}
	}

	// Changes after the backup go away, and the app runs again.
	write("second")
	inVolume("rm /data/private/key /data/link && echo later > /data/later")
	done, operation := restore(good)
	if operation.Status != "success" {
		t.Fatalf("restore: %s %s", operation.ErrorCode, operation.ErrorMessage)
	}
	assertNote("first")
	if startedAt() == before {
		t.Error("the app ran while its files changed")
	}
	if got, want := inVolume("cd /data && ls -A | tr '\\n' ' ' && stat -c '%u:%g %a' private/key && cat link"), "link note private 1234:4321 400\nsecret"; got != want {
		t.Errorf("files = %q, want %q", got, want)
	}

	// The files from before the restore are a backup too.
	safety, err := h.store.GetFileBackup(h.ctx, done.SafetyBackupID)
	if err != nil {
		t.Fatal(err)
	}
	if _, operation = restore(safety); operation.Status != "success" {
		t.Fatalf("restore the safety backup: %s %s", operation.ErrorCode, operation.ErrorMessage)
	}
	assertNote("second")

	// A damaged backup changes nothing and does not stop the app.
	for key, object := range storage.objects {
		if strings.Contains(key, good.ID) {
			object[len(object)-1] ^= 1
		}
	}
	before = startedAt()
	if _, operation = restore(good); operation.ErrorCode != "file_restore_download_failed" {
		t.Errorf("restore of a damaged backup: %s %s %s", operation.Status, operation.ErrorCode, operation.ErrorMessage)
	}
	assertNote("second")
	if startedAt() != before {
		t.Error("a restore that failed stopped the app")
	}
	if got := inVolume("ls -A /data | tr '\\n' ' '"); got != "later note private" {
		t.Errorf("files after a failed restore = %q", got)
	}

	storage.broken.Store(true)
	if failed, operation := backUp(); failed.Status != "failed" || operation.ErrorCode != "file_backup_upload_failed" {
		t.Errorf("backup without a bucket: %s %s %s", failed.Status, operation.ErrorCode, operation.ErrorMessage)
	}
	storage.broken.Store(false)

	objects := len(storage.objects)
	if _, err := fileBackups.Delete(h.ctx, good.ID); err != nil || len(storage.objects) != objects-1 {
		t.Errorf("delete: %v, %d objects of %d are left", err, len(storage.objects), objects)
	}
}
