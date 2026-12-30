package services

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/furious-fury/HostForge/internal/dockertest"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/moby/moby/api/types/container"
)

// A deploy must use the limits of the moment, not the ones HostForge started
// with.
func TestApplicationContainerGetsTheLimitsFromSettings(t *testing.T) {
	ctx := t.Context()
	cfg, store, target := buildTestDeployTarget(t, "limits")
	cfg.AppContainerMemoryLimitBytes, cfg.AppContainerCPULimitMillis = 512<<20, 1000
	job, err := PrepareServiceDeploy(ctx, cfg, store, target, "manual", "operator", "", "")
	if err != nil {
		t.Fatal(err)
	}
	var created container.CreateRequest
	dockerClient := dockertest.NewClient(t, func(request *http.Request) (*http.Response, error) {
		switch path := request.URL.Path; {
		case strings.HasSuffix(path, "/containers/create"):
			if err := json.NewDecoder(request.Body).Decode(&created); err != nil {
				t.Error(err)
			}
			return dockertest.Response(request, http.StatusCreated, `{"Id":"new"}`), nil
		case strings.HasSuffix(path, "/start"):
			return dockertest.Response(request, http.StatusNoContent, ""), nil
		default:
			return dockertest.Response(request, http.StatusOK, `{"Id":"shared","Labels":{"dev.hostforge.managed":"true","dev.hostforge.resource-type":"shared-network"}}`), nil
		}
	})
	run := func() *container.HostConfig {
		t.Helper()
		if _, err := runApplicationContainer(ctx, cfg, store, dockerClient, job, 20001, nil, nil); err != nil {
			t.Fatal(err)
		}
		return created.HostConfig
	}

	if got := run(); got.Memory != 512<<20 || got.NanoCPUs != 1_000_000_000 {
		t.Fatalf("limits=%d/%d, want the ones of the config file", got.Memory, got.NanoCPUs)
	}
	if got := run().LogConfig; got.Type != "json-file" || got.Config["max-size"] != "26214400" || got.Config["max-file"] != "4" {
		t.Fatalf("log=%+v, want 100 MB in 4 files", got)
	}
	memory, cpu, logs := int64(2<<30), 0, int64(0)
	if err := store.SaveServerSettings(ctx, repository.ServerSettingsChange{AppMemoryBytes: &memory, AppCPUMillis: &cpu, AppLogBytes: &logs}); err != nil {
		t.Fatal(err)
	}
	if got := run(); got.Memory != memory || got.NanoCPUs != 0 || got.LogConfig.Type != "" {
		t.Fatalf("limits=%d/%d, want the saved ones", got.Memory, got.NanoCPUs)
	}
}
