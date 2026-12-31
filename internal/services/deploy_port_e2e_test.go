//go:build e2e

package services_test

import (
	"errors"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/models"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/services"
)

// TestTwoDeploysAtOnceEndToEnd deploys two apps from one repository at the same
// time, like a push to both does.
func TestTwoDeploysAtOnceEndToEnd(t *testing.T) {
	h := newDeployHarness(t)
	h.commitVersion("v1")
	first := h.target
	service, err := h.store.CreateService(h.ctx, repository.CreateServiceInput{
		ApplicationID: first.Application.ID, Name: "second-app", RepoURL: h.repoDir, GitHubInstallationID: 1,
		InternalPort: 8080, HealthCheckPath: "/",
		InitialEnvironmentID: first.Environment.ID, InitialBranch: "main",
	})
	if err != nil {
		t.Fatal(err)
	}
	second, err := services.ResolveDeployTarget(h.ctx, h.store, service.ID, first.Environment.ID)
	if err != nil {
		t.Fatal(err)
	}
	targets := []services.DeployTarget{first, second}
	t.Cleanup(func() {
		for _, h.target = range targets {
			h.removeDockerResources()
		}
	})

	var queued []string
	for _, h.target = range targets {
		id := h.queueDeploy("webhook", "")
		queued = append(queued, id)
		// The next one starts during this build. Two that look for a port in the
		// same moment can miss each other by luck.
		eventually(t, "the deploy to have its code", func() error {
			deployment, err := h.store.GetServiceDeployment(h.ctx, id)
			if err == nil && deployment.CommitHash == "" {
				err = errors.New("no commit yet")
			}
			return err
		})
		time.Sleep(500 * time.Millisecond)
	}
	ports := map[int]bool{}
	for _, id := range queued {
		deployment := h.waitForDeploy(id)
		if deployment.Status != models.DeploymentSuccess {
			t.Errorf("deploy finished %s: %s", deployment.Status, deployment.ErrorMessage)
			continue
		}
		port := h.containerOf(deployment).HostPort
		ports[port] = true
		if body, err := get(port); err != nil || body != "v1" {
			t.Errorf("port %d answered %q, %v", port, body, err)
		}
	}
	if len(ports) != len(targets) {
		t.Errorf("the apps have the ports %v, want one each", ports)
	}
}
