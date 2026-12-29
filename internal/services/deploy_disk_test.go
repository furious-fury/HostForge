package services

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/furious-fury/HostForge/internal/dockertest"
	"github.com/furious-fury/HostForge/internal/git"
	"github.com/furious-fury/HostForge/internal/models"
)

// cloneProbe reports whether a deploy got as far as cloning, then stops it.
type cloneProbe struct{ reached bool }

func (p *cloneProbe) ResolveInstallationAuth(context.Context, int64) (git.AuthOptions, error) {
	p.reached = true
	return git.AuthOptions{}, errors.New("stop before cloning")
}

// HOSTFORGE_RAILPACK_MIN_FREE_DISK_BYTES used to be validated but never
// compared with free space, so a build could start on a full disk.
func TestDeployChecksFreeDiskBeforeCloning(t *testing.T) {
	existing := t.TempDir()
	cases := []struct {
		name       string
		dockerRoot string
		minFree    int64
		wantCode   string
		wantClone  bool
	}{
		{"enough space", existing, 1, "git_auth_prepare_failed", true},
		{"low disk", existing, math.MaxInt64, "low_disk_space", false},
		{"docker storage cannot be measured", filepath.Join(existing, "missing"), 1, "disk_space_check_failed", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			cfg, store, target := buildTestDeployTarget(t, "disk")
			cfg.RailpackMinFreeDiskBytes = tc.minFree
			target.Service.GitHubInstallationID = 1
			job, err := PrepareServiceDeploy(ctx, cfg, store, target, "manual", "operator", "", "")
			if err != nil {
				t.Fatal(err)
			}
			info, err := json.Marshal(map[string]string{"DockerRootDir": tc.dockerRoot})
			if err != nil {
				t.Fatal(err)
			}
			dockerClient := dockertest.NewClient(t, func(request *http.Request) (*http.Response, error) {
				if !strings.HasSuffix(request.URL.Path, "/info") {
					t.Errorf("unexpected Docker request %s %s", request.Method, request.URL.Path)
				}
				return dockertest.Response(request, http.StatusOK, string(info)), nil
			})

			probe := &cloneProbe{}
			if _, err := ExecuteDeploy(ctx, slog.Default(), cfg, store, job, nil, dockerClient, probe, nil); err == nil {
				t.Fatal("expected the deploy to fail")
			}

			if probe.reached != tc.wantClone {
				t.Errorf("reached clone = %v, want %v", probe.reached, tc.wantClone)
			}
			deployment, err := store.GetServiceDeployment(ctx, job.Deployment.ID)
			if err != nil {
				t.Fatal(err)
			}
			if deployment.Status != models.DeploymentFailed || deployment.ErrorMessage != tc.wantCode {
				t.Errorf("deployment = %s (%q), want %s (%q)", deployment.Status, deployment.ErrorMessage, models.DeploymentFailed, tc.wantCode)
			}
			if !tc.wantClone {
				logs, err := os.ReadFile(job.LogsPath)
				if err != nil {
					t.Fatal(err)
				}
				if !strings.Contains(string(logs), "disk") {
					t.Errorf("deploy log does not explain the failure: %q", logs)
				}
			}
		})
	}
}
