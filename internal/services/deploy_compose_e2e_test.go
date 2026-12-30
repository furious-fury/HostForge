//go:build e2e

package services_test

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/services"
	mobyclient "github.com/moby/moby/client"
)

// The web part answers with the version, how often anybody asked, and what the
// migration wrote. So one request proves the build, the private names, the
// variables and the shared files.
const composeE2EFile = `
services:
  web:
    build:
      context: ..
      dockerfile: web.Dockerfile
      args: {GREETING: "%s"}
    command: httpd -f -p 8080 -h /www
    ports: ["80:8080"]
    environment:
      CACHE_HOST: ${CACHE_HOST:-cache}
    depends_on:
      cache: {condition: service_healthy}
      migrate: {condition: service_completed_successfully}
    volumes: ["shared:/shared:ro"]
  migrate:
    build:
      context: ..
      dockerfile: web.Dockerfile
      args: {GREETING: "%[1]s"}
    command: ["sh", "-c", "echo migrated-%[1]s > /shared/state"]
    volumes: ["shared:/shared"]
  worker:
    image: busybox:1.37
    command: %[2]s
  cache:
    image: redis:7-alpine
    ports: ["6379:6379"]
    volumes: ["cache-data:/data"]
    healthcheck: {test: ["CMD", "redis-cli", "ping"], interval: 1s, retries: 30}
volumes: {shared: {}, cache-data: {}}
`

func TestComposeEndToEnd(t *testing.T) {
	h := newDeployHarness(t)
	t.Cleanup(func() {
		// Docker keeps a volume or a network that a container still has.
		h.removeDockerResources()
		h.removeComposeLeftovers()
	})
	service := h.target.Service
	if _, err := h.store.UpdateService(h.ctx, service.ID, repository.CreateServiceInput{
		RepoURL: service.RepoURL, GitHubInstallationID: 1, DeployRuntime: services.ComposeRuntime, ComposeFile: "ops/shop.yml", InternalPort: 8080, HealthCheckPath: "/version",
	}); err != nil {
		t.Fatal(err)
	}
	version := func(name, worker string) {
		h.commitFile("web.Dockerfile", `FROM busybox:1.37
ARG GREETING
RUN mkdir -p /www/cgi-bin && echo "$GREETING" > /www/version
COPY --chmod=755 answer.sh /www/cgi-bin/answer
`)
		h.commitFile("answer.sh", `#!/bin/sh
printf 'Content-Type: text/plain\r\n\r\n'
cat /www/version /shared/state
printf 'INCR hits\r\nQUIT\r\n' | nc "$CACHE_HOST" 6379 | head -1
`)
		h.commitFile("ops/shop.yml", fmt.Sprintf(composeE2EFile, name, worker))
	}
	assertAnswer := func(d deployed, want string) {
		t.Helper()
		eventually(t, "the answer "+want, func() error {
			got, err := getPath(d.container.HostPort, "/cgi-bin/answer")
			if got = strings.Join(strings.Fields(got), " "); err == nil && got != want {
				err = fmt.Errorf("answer = %q", got)
			}
			return err
		})
	}
	states := func(d deployed) string {
		t.Helper()
		parts, err := h.store.ListDeploymentContainers(h.ctx, d.deployment.ID)
		if err != nil {
			t.Fatal(err)
		}
		var out []string
		for _, part := range parts {
			runtime, err := docker.InspectApp(h.ctx, h.docker, part.DockerContainerID)
			if err != nil {
				t.Fatal(err)
			}
			out = append(out, fmt.Sprintf("%s=%s/%s", part.Part, strings.ToLower(part.Status), runtime.State))
		}
		return strings.Join(out, " ")
	}
	const allRun = "cache=running/running migrate=finished/finished web=running/running worker=running/running"

	version("v1", "sleep 100000")
	first := h.deploy()
	assertAnswer(first, "v1 migrated-v1 :1")
	if got := states(first); got != allRun {
		t.Errorf("parts = %s", got)
	}
	h.assertOnlyTheWebPartHasAPort(first)

	// The next version gets the same files, and nothing of the old one stays.
	version("v2", "sleep 100000")
	second := h.deploy()
	assertAnswer(second, "v2 migrated-v2 :2")
	eventually(t, "the old parts to be removed", func() error { return h.onlyDeployment(second) })

	// A part without an address that keeps failing fails the deploy, and the
	// old version comes back with all its parts.
	version("v3", `["sh", "-c", "echo no queue found; exit 3"]`)
	failed := h.deployExpectingFailure("compose_part_failed")
	log, _ := os.ReadFile(failed.LogsPath)
	if !strings.Contains(string(log), "no queue found") || !strings.Contains(string(log), "worker does not run") {
		t.Errorf("the log does not say what failed:\n%s", log)
	}
	assertAnswer(second, "v2 migrated-v3 :3")
	if got := states(second); got != allRun {
		t.Errorf("parts after a failed deploy = %s", got)
	}
	if err := h.onlyDeployment(second); err != nil {
		t.Error(err)
	}

	// A file that asks for the server never starts anything.
	h.commitFile("ops/shop.yml", "services:\n  web:\n    image: busybox\n    volumes: [/:/server]\n")
	refused := h.deployExpectingFailure("compose_file_refused")
	if log, _ = os.ReadFile(refused.LogsPath); !strings.Contains(string(log), `line 4: web: "/" is a folder of the server`) {
		t.Errorf("the log does not name the line:\n%s", log)
	}
	assertAnswer(second, "v2 migrated-v3 :4")

	// Stop and restart take every part, but not the migration.
	if _, err := services.StopServiceEnvironment(h.ctx, h.store, h.docker, service.ID, h.target.Environment.ID); err != nil {
		t.Fatal(err)
	}
	if got := states(second); strings.Contains(got, "/running") {
		t.Errorf("parts after stop = %s", got)
	}
	if _, err := services.RestartServiceEnvironment(h.ctx, h.store, h.docker, service.ID, h.target.Environment.ID); err != nil {
		t.Fatal(err)
	}
	assertAnswer(second, "v2 migrated-v3 :5")
	if got := states(second); got != allRun {
		t.Errorf("parts after restart = %s", got)
	}

	// A delete leaves nothing on the server.
	if _, err := services.DeleteServiceAndRuntime(h.ctx, slog.Default(), h.cfg, h.store, h.docker, service.ID, nil); err != nil {
		t.Fatal(err)
	}
	if left := h.composeLeftovers(); len(left) > 0 {
		t.Errorf("a delete left %v", left)
	}
}

func getPath(port int, path string) (string, error) {
	client := &http.Client{Timeout: 5 * time.Second}
	response, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d%s", port, path))
	if err != nil {
		return "", err
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	return string(body), err
}

func (h *deployHarness) assertOnlyTheWebPartHasAPort(d deployed) {
	h.t.Helper()
	parts, err := h.store.ListDeploymentContainers(h.ctx, d.deployment.ID)
	if err != nil {
		h.t.Fatal(err)
	}
	for _, part := range parts {
		inspected, err := h.docker.ContainerInspect(h.ctx, part.DockerContainerID, mobyclient.ContainerInspectOptions{})
		if err != nil {
			h.t.Fatal(err)
		}
		open := 0
		for _, bindings := range inspected.Container.HostConfig.PortBindings {
			for _, binding := range bindings {
				open++
				if !binding.HostIP.IsLoopback() {
					h.t.Errorf("%s listens on %s", part.Part, binding.HostIP)
				}
			}
		}
		if want := map[bool]int{true: 1}[part.Part == "web"]; open != want {
			h.t.Errorf("%s has %d ports on the server, want %d", part.Part, open, want)
		}
	}
}

// onlyDeployment checks that all containers and private networks of the app
// belong to one deployment.
func (h *deployHarness) onlyDeployment(d deployed) error {
	parts, err := h.store.ListDeploymentContainers(h.ctx, d.deployment.ID)
	if err != nil {
		return err
	}
	ids, err := h.serviceContainerIDs(h.ctx)
	if err != nil || len(ids) != len(parts) {
		return fmt.Errorf("the app has %d containers, want %d (%v)", len(ids), len(parts), err)
	}
	networks, err := h.appNetworks()
	if err != nil || len(networks) != 1 || networks[0] != docker.AppNetworkName(d.deployment.ID) {
		return fmt.Errorf("private networks = %v, %v", networks, err)
	}
	return nil
}

func (h *deployHarness) appNetworks() ([]string, error) {
	listed, err := h.docker.NetworkList(context.Background(), mobyclient.NetworkListOptions{
		Filters: make(mobyclient.Filters).Add("label", docker.EnvironmentIDLabel+"="+h.target.Environment.ID),
	})
	var names []string
	for _, item := range listed.Items {
		names = append(names, item.Name)
	}
	return names, err
}

func (h *deployHarness) composeLeftovers() []string {
	ctx := context.Background()
	left, _ := h.appNetworks()
	ids, _ := h.serviceContainerIDs(ctx)
	left = append(left, ids...)
	volumes, _ := h.docker.VolumeList(ctx, mobyclient.VolumeListOptions{Filters: make(mobyclient.Filters).Add("label", docker.ServiceIDLabel+"="+h.target.Service.ID)})
	for _, volume := range volumes.Items {
		left = append(left, volume.Name)
	}
	images, _ := docker.ListImagesByRepoPrefix(ctx, h.docker, "hostforge/")
	deployments, _ := h.store.ListServiceDeployments(ctx, h.target.Service.ID, "", 50)
	for _, image := range images {
		for _, tag := range image.RepoTags {
			for _, deployment := range deployments {
				if strings.HasPrefix(tag, deployment.ImageRef) {
					left = append(left, tag)
				}
			}
		}
	}
	return left
}

func (h *deployHarness) removeComposeLeftovers() {
	ctx := context.Background()
	networks, _ := h.appNetworks()
	for _, name := range networks {
		_, _ = h.docker.NetworkRemove(ctx, name, mobyclient.NetworkRemoveOptions{})
	}
	volumes, _ := h.docker.VolumeList(ctx, mobyclient.VolumeListOptions{Filters: make(mobyclient.Filters).Add("label", docker.ServiceIDLabel+"="+h.target.Service.ID)})
	for _, volume := range volumes.Items {
		_, _ = docker.RemoveAppVolume(ctx, h.docker, volume.Name)
	}
}
