package services

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/dockertest"
	"github.com/furious-fury/HostForge/internal/models"
	"github.com/furious-fury/HostForge/internal/repository"
	mobyclient "github.com/moby/moby/client"
)

func TestCleanStoragePath(t *testing.T) {
	for in, want := range map[string]string{
		"/data": "/data", " /data/ ": "/data", "/app/uploads": "/app/uploads", "/var/lib/my-app_1.0": "/var/lib/my-app_1.0", "/library": "/library",
	} {
		if got, err := CleanStoragePath(in); err != nil || got != want {
			t.Errorf("%q = %q, %v, want %q", in, got, err, want)
		}
	}
	for _, in := range []string{"", "/", "data", "./data", "/app", "/app/", "/app/.", "/app/../etc", "/data//x", "/etc", "/usr/local", "/tmp/x", "/mise", "/my data", "/data:ro", "/data,x"} {
		if got, err := CleanStoragePath(in); !errors.Is(err, ErrInvalidStoragePath) {
			t.Errorf("%q = %q, %v, want refused", in, got, err)
		}
	}
}

// storageTest is the app of seedSweepFixture, live in docker-live, on a Docker
// with one container that has the volume.
type storageTest struct {
	store   *repository.Store
	docker  *mobyclient.Client
	job     DeployJob
	state   string
	volume  string // The volume that docker-live has.
	inUse   bool
	stopErr bool
	calls   []string
}

func newStorageTest(t *testing.T) *storageTest {
	store, serviceID, environmentID := seedSweepFixture(t)
	if _, err := store.UpdateServiceEnvironment(t.Context(), serviceID, environmentID, "main", false); err != nil {
		t.Fatal(err)
	}
	target, err := ResolveDeployTarget(t.Context(), store, serviceID, environmentID)
	if err != nil {
		t.Fatal(err)
	}
	test := &storageTest{store: store, job: DeployJob{Target: &target}, state: "running", volume: "data"}
	test.docker = dockertest.NewClient(t, func(request *http.Request) (*http.Response, error) {
		path := request.URL.Path[strings.Index(request.URL.Path, "/v1.47")+len("/v1.47"):]
		if request.Method != http.MethodGet {
			test.calls = append(test.calls, request.Method+" "+path)
		}
		switch {
		case path == "/containers/docker-live/json":
			return dockertest.Response(request, http.StatusOK, `{"Id":"docker-live","State":{"Status":"`+test.state+`"},"Mounts":[{"Type":"volume","Name":"`+test.volume+`"}]}`), nil
		case strings.HasSuffix(path, "/stop"):
			if test.stopErr {
				return dockertest.Response(request, http.StatusInternalServerError, `{"message":"no"}`), nil
			}
			test.state = "exited"
		case strings.HasSuffix(path, "/start"):
			test.state = "running"
		case request.Method == http.MethodGet && strings.HasPrefix(path, "/volumes/"):
			labels := `"dev.hostforge.managed":"true","dev.hostforge.resource-type":"app-volume"`
			if strings.HasSuffix(path, "/foreign") {
				labels = ""
			}
			return dockertest.Response(request, http.StatusOK, `{"Name":"x","Labels":{`+labels+`}}`), nil
		case request.Method == http.MethodDelete && test.inUse:
			return dockertest.Response(request, http.StatusConflict, `{"message":"volume is in use"}`), nil
		}
		return dockertest.Response(request, http.StatusNoContent, ""), nil
	})
	return test
}

func (test *storageTest) wantCalls(t *testing.T, want ...string) {
	t.Helper()
	if !slices.Equal(test.calls, want) {
		t.Fatalf("calls=%q, want %q", test.calls, want)
	}
}

func (test *storageTest) addFolder(t *testing.T) repository.AppStorage {
	t.Helper()
	folder, err := test.store.AddAppStorage(t.Context(), test.job.serviceID(), "/data")
	if err != nil {
		t.Fatal(err)
	}
	return folder
}

const (
	stopCall  = "POST /containers/docker-live/stop"
	startCall = "POST /containers/docker-live/start"
)

func TestDeployPausesTheOldVersionOnlyWhenItSharesFiles(t *testing.T) {
	data := []docker.VolumeMount{{Name: "data", Path: "/data"}}
	pause := func(t *testing.T, test *storageTest, volumes []docker.VolumeMount) (func(), error) {
		return pauseForStorage(t.Context(), discardLog(), test.store, test.docker, test.job.serviceID(), test.job.environmentID(), volumes)
	}
	for name, test := range map[string]struct {
		prepare func(*storageTest)
		volumes []docker.VolumeMount
	}{
		"no storage":                    {func(*storageTest) {}, nil},
		"the old version has no folder": {func(test *storageTest) { test.volume = "other" }, data},
		"the operator stopped the app":  {func(test *storageTest) { test.state = "exited" }, data},
	} {
		t.Run(name, func(t *testing.T) {
			storage := newStorageTest(t)
			test.prepare(storage)
			resume, err := pause(t, storage, test.volumes)
			if err != nil {
				t.Fatal(err)
			}
			resume()
			storage.wantCalls(t)
		})
	}
	t.Run("shared files", func(t *testing.T) {
		storage := newStorageTest(t)
		resume, err := pause(t, storage, data)
		if err != nil {
			t.Fatal(err)
		}
		storage.wantCalls(t, stopCall)
		resume()
		storage.wantCalls(t, stopCall, startCall)
	})
	t.Run("a stop that fails", func(t *testing.T) {
		storage := newStorageTest(t)
		storage.stopErr = true
		if _, err := pause(t, storage, data); err == nil {
			t.Fatal("the new version must not start next to the old one")
		}
		storage.wantCalls(t, stopCall, startCall)
	})
}

func TestStartBringsBackAnAppThatABrokenDeployStopped(t *testing.T) {
	test := newStorageTest(t)
	test.state = "exited"
	start := func() {
		t.Helper()
		if err := StartAppsAfterBrokenDeploy(t.Context(), discardLog(), test.store, test.docker); err != nil {
			t.Fatal(err)
		}
	}
	start()
	test.wantCalls(t) // An app without storage is never paused by a deploy.
	test.addFolder(t)
	start()
	start()
	test.wantCalls(t, startCall)
}

func TestRestartWaitsForADeployOfAnAppWithStorage(t *testing.T) {
	test := newStorageTest(t)
	ctx := t.Context()
	restart := func() error {
		_, err := RestartServiceEnvironment(ctx, test.store, test.docker, test.job.serviceID(), test.job.environmentID())
		return err
	}
	deployment, err := test.store.CreateServiceDeployment(ctx, repository.CreateServiceDeploymentInput{ServiceID: test.job.serviceID(), EnvironmentID: test.job.environmentID()})
	if err != nil {
		t.Fatal(err)
	}
	if err := test.store.UpdateDeploymentStatus(ctx, deployment.ID, models.DeploymentBuilding, ""); err != nil {
		t.Fatal(err)
	}
	if err := restart(); err != nil {
		t.Fatalf("without storage: %v", err)
	}
	test.addFolder(t)
	if err := restart(); FirstPublicCode(err) != "service_deploying" {
		t.Fatalf("during the deploy: %v", err)
	}
	if err := test.store.UpdateDeploymentStatus(ctx, deployment.ID, models.DeploymentFailed, "x"); err != nil {
		t.Fatal(err)
	}
	if err := restart(); err != nil {
		t.Fatalf("after the deploy: %v", err)
	}
}

func TestRemovedFilesGoWhenNoContainerHasThem(t *testing.T) {
	test := newStorageTest(t)
	ctx := t.Context()
	folder := test.addFolder(t)
	for _, name := range []string{"old", "foreign"} {
		if err := test.store.SaveAppVolume(ctx, repository.AppVolume{Name: name, StorageID: folder.ID, EnvironmentID: test.job.environmentID()}); err != nil {
			t.Fatal(err)
		}
	}
	remove := func(want int) error {
		t.Helper()
		removed, err := RemoveDeletedAppVolumes(ctx, discardLog(), test.store, test.docker)
		if removed != want {
			t.Fatalf("removed=%d err=%v, want %d", removed, err, want)
		}
		return err
	}
	if err := remove(0); err != nil {
		t.Fatal(err)
	}
	test.wantCalls(t) // The app still has the folder.

	if err := test.store.RemoveAppStorage(ctx, test.job.serviceID(), folder.ID); err != nil {
		t.Fatal(err)
	}
	test.inUse = true
	if err := remove(0); err == nil {
		t.Fatal("a volume that HostForge did not make must give an error")
	}
	test.inUse = false
	_ = remove(1)
	_ = remove(0)
	test.wantCalls(t, "DELETE /volumes/old", "DELETE /volumes/old")
}

func TestPausedAppIsNotReportedAsDown(t *testing.T) {
	test := newWatchTest(t)
	store := test.watch.store
	targets, err := store.ListActiveServiceMetricTargets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	deployment, err := store.CreateServiceDeployment(t.Context(), repository.CreateServiceDeploymentInput{ServiceID: targets[0].ServiceID, EnvironmentID: targets[0].EnvironmentID})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.UpdateDeploymentStatus(t.Context(), deployment.ID, models.DeploymentBuilding, ""); err != nil {
		t.Fatal(err)
	}
	test.runtime = docker.AppRuntime{State: docker.AppStopped}
	test.pass(10 * time.Minute)
	test.wantEvents(AppHealthEvent)
	if err := store.UpdateDeploymentStatus(t.Context(), deployment.ID, models.DeploymentFailed, "x"); err != nil {
		t.Fatal(err)
	}
	test.pass(10 * time.Minute)
	test.wantEvents(AppHealthEvent, "failed: App is not running ")
}
