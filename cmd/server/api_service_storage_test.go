package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/furious-fury/HostForge/internal/dockertest"
	"github.com/furious-fury/HostForge/internal/repository"
)

func TestServiceStorage(t *testing.T) {
	s := newAPITestServer(t)
	ctx := t.Context()
	var deleted []string
	s.dockerClient = dockertest.NewClient(t, func(request *http.Request) (*http.Response, error) {
		volume := `{"Name":"files","Labels":{"dev.hostforge.managed":"true","dev.hostforge.resource-type":"app-volume"},"UsageData":{"Size":0,"RefCount":1}}`
		switch {
		case strings.HasSuffix(request.URL.Path, "/system/df"):
			return dockertest.Response(request, http.StatusOK, `{"Volumes":[`+volume+`],"VolumeUsage":{"Items":[`+volume+`]}}`), nil
		case request.Method == http.MethodDelete:
			deleted = append(deleted, request.URL.Path)
			return dockertest.Response(request, http.StatusNoContent, ""), nil
		}
		return dockertest.Response(request, http.StatusOK, volume), nil
	})
	project, err := s.store.CreateApplication(ctx, "Shop", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := s.store.ListApplicationEnvironments(ctx, project.ID)
	if err != nil {
		t.Fatal(err)
	}
	service, err := s.store.CreateService(ctx, repository.CreateServiceInput{ApplicationID: project.ID, Name: "web", RepoURL: "https://github.com/acme/web"})
	if err != nil {
		t.Fatal(err)
	}
	call := func(method, path, body string, code int, want string) {
		t.Helper()
		recorder := httptest.NewRecorder()
		s.handleServices(recorder, httptest.NewRequest(method, "/api/services/"+service.ID+"/storage"+path, strings.NewReader(body)))
		if recorder.Code != code || !strings.Contains(recorder.Body.String(), want) {
			t.Fatalf("%s %s = %d %s, want %d %s", method, path, recorder.Code, recorder.Body, code, want)
		}
	}
	call(http.MethodGet, "", "", http.StatusOK, `"folders":[]`)
	call(http.MethodPost, "", `{"path":"/app"}`, http.StatusUnprocessableEntity, "invalid_storage_path")
	call(http.MethodPost, "", `{"path":"/data/"}`, http.StatusCreated, `"path":"/data"`)
	call(http.MethodPost, "", `{"path":"/data"}`, http.StatusConflict, "duplicate_storage_path")
	call(http.MethodGet, "", "", http.StatusOK, `"volumes":[]`)

	folders, err := s.store.ListAppStorage(ctx, service.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.store.SaveAppVolume(ctx, repository.AppVolume{Name: "files", StorageID: folders[0].ID, EnvironmentID: environments[0].ID}); err != nil {
		t.Fatal(err)
	}
	// An empty volume has a size too.
	call(http.MethodGet, "", "", http.StatusOK, `"volumes":[{"environment_id":"`+environments[0].ID+`","environment_name":"Production","size_bytes":0}]`)
	other, err := s.store.CreateService(ctx, repository.CreateServiceInput{ApplicationID: project.ID, Name: "api", RepoURL: "https://github.com/acme/api"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.store.AddAppStorage(ctx, other.ID, "/uploads"); err != nil {
		t.Fatal(err)
	}
	recorder := httptest.NewRecorder()
	s.handleStorage(recorder, httptest.NewRequest(http.MethodGet, "/api/storage", nil))
	all := decodeResponse(t, recorder)["folders"].([]any)
	if len(all) != 2 {
		t.Fatalf("every folder = %v, want two", all)
	}
	first, second := all[0].(map[string]any), all[1].(map[string]any)
	if first["path"] != "/uploads" || first["service_name"] != "api" || first["application_name"] != "Shop" || first["environment_id"] != environments[0].ID || len(first["volumes"].([]any)) != 0 || second["path"] != "/data" {
		t.Fatalf("unexpected list: %v", all)
	}
	call(http.MethodDelete, "/unknown", "", http.StatusNotFound, "storage_not_found")
	if len(deleted) != 0 {
		t.Fatalf("deleted %v too early", deleted)
	}
	call(http.MethodDelete, "/"+folders[0].ID, "", http.StatusOK, "deleted")
	if len(deleted) != 1 || !strings.HasSuffix(deleted[0], "/volumes/files") {
		t.Fatalf("deleted=%v, want the volume", deleted)
	}
	call(http.MethodGet, "", "", http.StatusOK, `"folders":[]`)
}
