package repository

import (
	"context"
	"errors"
	"testing"
)

func TestAppVolumesOutliveTheirFolderAppAndProject(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	project, err := store.CreateApplication(ctx, "Shop", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := store.ListApplicationEnvironments(ctx, project.ID)
	if err != nil {
		t.Fatal(err)
	}
	add := func(name string) (Service, AppStorage) {
		t.Helper()
		service, err := store.CreateService(ctx, CreateServiceInput{ApplicationID: project.ID, Name: name, RepoURL: "https://github.com/acme/" + name})
		if err != nil {
			t.Fatal(err)
		}
		folder, err := store.AddAppStorage(ctx, service.ID, "/data")
		if err != nil {
			t.Fatal(err)
		}
		if err := store.SaveAppVolume(ctx, AppVolume{Name: name, StorageID: folder.ID, EnvironmentID: environments[0].ID}); err != nil {
			t.Fatal(err)
		}
		return service, folder
	}
	wantRemoved := func(want ...string) {
		t.Helper()
		volumes, err := store.RemovedAppVolumes(ctx)
		if err != nil || len(volumes) != len(want) {
			t.Fatalf("removed=%+v err=%v, want %v", volumes, err, want)
		}
		for i, volume := range volumes {
			if volume.Name != want[i] {
				t.Fatalf("removed=%+v, want %v", volumes, want)
			}
		}
	}

	api, folder := add("api")
	worker, _ := add("worker")
	add("web")
	if _, err := store.AddAppStorage(ctx, api.ID, "/data"); !errors.Is(err, ErrDuplicateStorage) {
		t.Fatalf("same folder twice: %v", err)
	}
	if err := store.RemoveAppStorage(ctx, worker.ID, folder.ID); !errors.Is(err, ErrStorageNotFound) {
		t.Fatalf("folder of another app: %v", err)
	}
	wantRemoved()

	if err := store.RemoveAppStorage(ctx, api.ID, folder.ID); err != nil {
		t.Fatal(err)
	}
	wantRemoved("api")
	if err := store.DeleteService(ctx, worker.ID); err != nil {
		t.Fatal(err)
	}
	wantRemoved("api", "worker")
	if err := store.DeleteApplication(ctx, project.ID); err != nil {
		t.Fatal(err)
	}
	wantRemoved("api", "web", "worker")
	if err := store.ForgetAppVolume(ctx, "web"); err != nil {
		t.Fatal(err)
	}
	wantRemoved("api", "worker")
}
