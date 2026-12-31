//go:build e2e

package services_test

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/database"
	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/git"
	"github.com/furious-fury/HostForge/internal/models"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/services"
	"github.com/furious-fury/HostForge/internal/workers"
	gogit "github.com/go-git/go-git/v5"
	"github.com/go-git/go-git/v5/plumbing"
	"github.com/go-git/go-git/v5/plumbing/object"
	"github.com/moby/moby/api/types/container"
	mobyclient "github.com/moby/moby/client"
)

// deployTimeout bounds one deploy, including a cold pull of the builder and
// runtime base images.
const deployTimeout = 8 * time.Minute

// anonymousGitAuth stands in for the GitHub App: the fixture repository is
// cloned from local disk and needs no credential.
type anonymousGitAuth struct{}

func (anonymousGitAuth) ResolveInstallationAuth(context.Context, int64) (git.AuthOptions, error) {
	return git.AuthOptions{}, nil
}

// TestDeployEndToEnd builds and runs a real application twice through the
// deploy queue, against a real Docker daemon and a real BuildKit, and checks
// that the second deploy takes over from the first.
//
// Run it with scripts/e2e-deploy.sh, which provides the pinned builder. A
// missing dependency fails the test rather than skipping it: a skip prints
// "ok", which would hide that nothing was deployed.
func TestDeployEndToEnd(t *testing.T) {
	h := newDeployHarness(t)

	firstCommit := h.commitVersion("v1")
	first := h.deploy()
	h.assertServing(first, "v1", firstCommit)

	secondCommit := h.commitVersion("v2")
	second := h.deploy()
	h.assertServing(second, "v2", secondCommit)

	if first.deployment.ID == second.deployment.ID || first.container.DockerContainerID == second.container.DockerContainerID {
		t.Fatalf("second deploy reused the first: deployment %s, container %s", second.deployment.ID, second.container.DockerContainerID)
	}
	h.assertRetired(first)
}

// TestFailedDeployEndToEnd deploys a working version, then two broken ones,
// and checks after each failure that the working version still serves and that
// nothing from the failed deploy is left running.
func TestFailedDeployEndToEnd(t *testing.T) {
	h := newDeployHarness(t)

	goodCommit := h.commitVersion("v1")
	good := h.deploy()
	h.assertServing(good, "v1", goodCommit)

	h.commitVersion("unhealthy")
	unhealthy := h.deployExpectingFailure("health_check_failed")
	h.assertServing(good, "v1", goodCommit)
	h.assertOnlyContainer(good)
	// The row proves the bad version really started, so this failure came
	// from the health check and not from an earlier step.
	row, err := h.store.GetContainerByDeploymentID(h.ctx, unhealthy.ID)
	if err != nil {
		t.Fatalf("read failed deploy's container row: %v", err)
	}
	if row.Status != "REMOVED" {
		t.Errorf("failed deploy's container row = %s, want REMOVED", row.Status)
	}

	h.commitFile("broken.go", "package main\n\nfunc broken( {\n")
	h.deployExpectingFailure("railpack_build_failed")
	h.assertServing(good, "v1", goodCommit)
	h.assertOnlyContainer(good)
}

// TestCrashedAppEndToEnd crashes a deployed application and checks that Docker's
// answer, as HostForge reads it, follows each thing that can happen to it.
func TestCrashedAppEndToEnd(t *testing.T) {
	h := newDeployHarness(t)
	h.commitVersion("v1")
	app := h.deploy()
	expect := func(step string, want docker.AppState, accept func(docker.AppRuntime) bool) {
		t.Helper()
		eventually(t, step, func() error {
			got, err := docker.InspectApp(h.ctx, h.docker, app.container.DockerContainerID)
			if err == nil && (got.State != want || !accept(got)) {
				err = fmt.Errorf("app is %+v, want %s", got, want)
			}
			return err
		})
	}
	restart := func() {
		t.Helper()
		if _, err := services.RestartServiceEnvironment(h.ctx, h.store, h.docker, h.target.Service.ID, h.target.Environment.ID); err != nil {
			t.Fatal(err)
		}
	}

	expect("new app runs", docker.AppRunning, func(r docker.AppRuntime) bool { return r.Restarts == 0 })
	// The answer is always an error: the app ends before it replies.
	_, _ = http.Get(fmt.Sprintf("http://127.0.0.1:%d/crash", app.container.HostPort))
	expect("crash is noticed", docker.AppCrashing, func(r docker.AppRuntime) bool { return r.Restarts == 1 })
	restart()
	expect("restart clears the crash", docker.AppRunning, func(r docker.AppRuntime) bool { return r.Restarts == 0 })
	if err := docker.StopContainer(h.ctx, h.docker, app.container.DockerContainerID); err != nil {
		t.Fatal(err)
	}
	expect("stop outside HostForge is noticed", docker.AppStopped, func(docker.AppRuntime) bool { return true })
	restart()
	expect("restart starts a stopped app", docker.AppRunning, func(docker.AppRuntime) bool { return true })
	if err := docker.StopAndRemove(h.ctx, h.docker, app.container.DockerContainerID); err != nil {
		t.Fatal(err)
	}
	expect("removed container is noticed", docker.AppMissing, func(docker.AppRuntime) bool { return true })
}

// TestStorageEndToEnd checks that the files of an app stay after a deploy, that
// two versions never have them at the same time, that a failed deploy brings
// the old version back, and that a removed folder really goes.
func TestStorageEndToEnd(t *testing.T) {
	h := newDeployHarness(t)
	folder, err := h.store.AddAppStorage(h.ctx, h.target.Service.ID, "/data")
	if err != nil {
		t.Fatal(err)
	}
	volume := "hostforge-app-" + folder.ID + "-" + h.target.Environment.ID
	t.Cleanup(func() {
		if _, err := docker.RemoveAppVolume(context.Background(), h.docker, volume); err != nil {
			t.Errorf("clean up volume: %v", err)
		}
	})
	// Registered after the volume, so it runs before: Docker keeps a volume that
	// a container still has.
	t.Cleanup(h.removeDockerResources)
	url := func(d deployed) string { return fmt.Sprintf("http://127.0.0.1:%d/data/note", d.container.HostPort) }
	assertNote := func(d deployed) {
		t.Helper()
		eventually(t, "the saved note", func() error {
			response, err := http.Get(url(d))
			if err != nil {
				return err
			}
			defer response.Body.Close()
			if body, _ := io.ReadAll(response.Body); string(body) != "keep me" {
				return fmt.Errorf("note = %d %q", response.StatusCode, body)
			}
			return nil
		})
	}
	state := func(d deployed) *container.State {
		t.Helper()
		inspected, err := h.docker.ContainerInspect(h.ctx, d.container.DockerContainerID, mobyclient.ContainerInspectOptions{})
		if err != nil {
			t.Fatal(err)
		}
		return inspected.Container.State
	}

	h.commitVersion("v1")
	first := h.deploy()
	response, err := http.Post(url(first), "text/plain", strings.NewReader("keep me"))
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("save the note: %s", response.Status)
	}

	secondCommit := h.commitVersion("v2")
	second := h.deploy()
	if stopped, started := state(first).FinishedAt, state(second).StartedAt; stopped > started || state(first).Running {
		t.Errorf("the old version ended at %s, after the new one started at %s", stopped, started)
	}
	assertNote(second)
	h.assertRetired(first)

	h.commitVersion("unhealthy")
	h.deployExpectingFailure("health_check_failed")
	assertNote(second)
	h.assertServing(second, "v2", secondCommit)
	h.assertOnlyContainer(second)

	if err := h.store.RemoveAppStorage(h.ctx, h.target.Service.ID, folder.ID); err != nil {
		t.Fatal(err)
	}
	h.commitVersion("v3")
	third := h.deploy()
	h.assertRetired(second)
	eventually(t, "the volume to be removed", func() error {
		if _, err := h.docker.VolumeInspect(h.ctx, volume, mobyclient.VolumeInspectOptions{}); !docker.IsNotFound(err) {
			return fmt.Errorf("volume is still there: %v", err)
		}
		return nil
	})
	if response, err = http.Get(url(third)); err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusNotFound {
		t.Errorf("a removed folder still answers %s", response.Status)
	}
}

type deployHarness struct {
	t        *testing.T
	ctx      context.Context
	cfg      *config.Config
	store    *repository.Store
	docker   *mobyclient.Client
	target   services.DeployTarget
	repoDir  string
	repo     *gogit.Repository
	worktree *gogit.Worktree
}

type deployed struct {
	deployment models.Deployment
	container  models.Container
}

func newDeployHarness(t *testing.T) *deployHarness {
	t.Helper()
	return startDeployHarness(t, func(*deployHarness) services.RouteNotifier { return nil })
}

// startDeployHarness calls newNotifier once the store and config exist and
// before any deploy can run.
func startDeployHarness(t *testing.T, newNotifier func(*deployHarness) services.RouteNotifier) *deployHarness {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	// BuildKit reads the worktree through a bind mount, so it must live in
	// the directory the script mounted, not in t.TempDir.
	root := os.Getenv("HOSTFORGE_E2E_ROOT")
	if root == "" {
		t.Fatal("HOSTFORGE_E2E_ROOT is not set; run scripts/e2e-deploy.sh")
	}
	root = filepath.Join(root, t.Name())
	cfg, err := config.Load(filepath.Join(root, "data"))
	if err != nil {
		t.Fatalf("load config: %v", err)
	}
	if err := services.ValidateRuntimeConfig(cfg); err != nil {
		t.Fatalf("invalid config: %v", err)
	}
	if err := services.ValidateRailpackReadiness(ctx, cfg); err != nil {
		t.Fatalf("builder is not ready: %v", err)
	}

	dockerClient, err := docker.NewClient(ctx)
	if err != nil {
		t.Fatalf("docker is required: %v", err)
	}
	t.Cleanup(func() { _ = dockerClient.Close() })

	db, err := database.OpenSQLite(ctx, filepath.Join(t.TempDir(), "hostforge.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	h := &deployHarness{t: t, ctx: ctx, cfg: cfg, store: repository.New(db), docker: dockerClient}
	h.createRepository(filepath.Join(root, "repo"))
	h.createTarget()
	t.Cleanup(h.removeDockerResources)
	notifier := newNotifier(h)
	h.startDeployRuntime(cancel, notifier)
	routes, ok := notifier.(services.RouteTable)
	if !ok {
		routes = noRoutes{}
	}
	services.StartSupersededContainerLoop(h.ctx, slog.New(slog.NewTextHandler(os.Stdout, nil)), h.store, h.docker, routes)
	return h
}

// noRoutes stands in for Caddy in a test that runs without it.
type noRoutes struct{}

func (noRoutes) RoutesTo(int) bool { return false }

func (h *deployHarness) createRepository(dir string) {
	h.t.Helper()
	if err := os.CopyFS(dir, os.DirFS("testdata/e2e-app")); err != nil {
		h.t.Fatalf("copy fixture: %v", err)
	}
	repo, err := gogit.PlainInitWithOptions(dir, &gogit.PlainInitOptions{
		InitOptions: gogit.InitOptions{DefaultBranch: plumbing.NewBranchReferenceName("main")},
	})
	if err != nil {
		h.t.Fatalf("init fixture repository: %v", err)
	}
	h.repoDir, h.repo = dir, repo
	if h.worktree, err = repo.Worktree(); err != nil {
		h.t.Fatal(err)
	}
}

func (h *deployHarness) createTarget() {
	h.t.Helper()
	app, err := h.store.CreateApplication(h.ctx, "Deploy E2E", "")
	if err != nil {
		h.t.Fatal(err)
	}
	environments, err := h.store.ListApplicationEnvironments(h.ctx, app.ID)
	if err != nil || len(environments) == 0 {
		h.t.Fatalf("list environments: %d found, error %v", len(environments), err)
	}
	service, err := h.store.CreateService(h.ctx, repository.CreateServiceInput{
		ApplicationID: app.ID, Name: "e2e-app", RepoURL: h.repoDir, GitHubInstallationID: 1,
		InternalPort: 8080, HealthCheckPath: "/",
		InitialEnvironmentID: environments[0].ID, InitialBranch: "main",
	})
	if err != nil {
		h.t.Fatal(err)
	}
	if h.target, err = services.ResolveDeployTarget(h.ctx, h.store, service.ID, environments[0].ID); err != nil {
		h.t.Fatal(err)
	}
}

func (h *deployHarness) startDeployRuntime(cancel context.CancelFunc, notifier services.RouteNotifier) {
	h.t.Helper()
	log := slog.New(slog.NewTextHandler(os.Stdout, nil))
	runtime, err := workers.New(workers.Config{Log: log, Store: h.store, Concurrency: 1, PollInterval: 100 * time.Millisecond})
	if err != nil {
		h.t.Fatal(err)
	}
	if err := runtime.Register(services.NewDeployOperationHandler(log, h.cfg, h.store, nil, h.docker,
		func(context.Context) services.GitAuthResolver { return anonymousGitAuth{} }, notifier)); err != nil {
		h.t.Fatal(err)
	}
	if err := runtime.Start(h.ctx); err != nil {
		h.t.Fatal(err)
	}
	// Registered last so it runs first: the worker must stop before its
	// containers are removed and its database is closed.
	h.t.Cleanup(func() {
		cancel()
		waitCtx, done := context.WithTimeout(context.Background(), time.Minute)
		defer done()
		if err := runtime.Wait(waitCtx); err != nil {
			h.t.Errorf("stop deploy runtime: %v", err)
		}
	})
}

func (h *deployHarness) commitVersion(version string) string {
	h.t.Helper()
	return h.commitFile("version.txt", version+"\n")
}

func (h *deployHarness) commitFile(name, content string) string {
	h.t.Helper()
	file := filepath.Join(h.repoDir, name)
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		h.t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(content), 0o644); err != nil {
		h.t.Fatal(err)
	}
	if err := h.worktree.AddWithOptions(&gogit.AddOptions{All: true}); err != nil {
		h.t.Fatal(err)
	}
	hash, err := h.worktree.Commit("Update "+name, &gogit.CommitOptions{
		AllowEmptyCommits: true,
		Author:            &object.Signature{Name: "e2e", Email: "e2e@example.com", When: time.Now()},
	})
	if err != nil {
		h.t.Fatalf("commit %s: %v", name, err)
	}
	return hash.String()
}

// runDeploy queues one deploy and waits for its operation, not its deployment
// row: the row is final before the leftover container is torn down.
func (h *deployHarness) runDeploy() models.Deployment {
	h.t.Helper()
	return h.waitForDeploy(h.queueDeploy("manual", ""))
}

func (h *deployHarness) queueDeploy(trigger, commit string) string {
	h.t.Helper()
	job, err := services.PrepareServiceDeploy(h.ctx, h.cfg, h.store, h.target, trigger, "e2e", commit, "")
	if err != nil {
		h.t.Fatalf("queue deploy: %v", err)
	}
	return job.Deployment.ID
}

func (h *deployHarness) waitForDeploy(id string) models.Deployment {
	h.t.Helper()
	deadline := time.Now().Add(deployTimeout)
	for {
		operation, err := h.store.GetOperation(h.ctx, id)
		if err != nil {
			h.t.Fatalf("read operation: %v", err)
		}
		if operation.Status != "queued" && operation.Status != "running" {
			break
		}
		if time.Now().After(deadline) {
			h.t.Fatalf("deploy %s still %s after %s", id, operation.Status, deployTimeout)
		}
		time.Sleep(200 * time.Millisecond)
	}
	deployment, err := h.store.GetServiceDeployment(h.ctx, id)
	if err != nil {
		h.t.Fatal(err)
	}
	return deployment
}

func (h *deployHarness) deploy() deployed {
	h.t.Helper()
	deployment := h.runDeploy()
	if deployment.Status != models.DeploymentSuccess {
		h.t.Fatalf("deploy %s finished %s: %s", deployment.ID, deployment.Status, deployment.ErrorMessage)
	}
	return deployed{deployment: deployment, container: h.containerOf(deployment)}
}

func (h *deployHarness) containerOf(deployment models.Deployment) models.Container {
	h.t.Helper()
	container, err := h.store.GetContainerByDeploymentID(h.ctx, deployment.ID)
	if err != nil {
		h.t.Fatalf("read container row: %v", err)
	}
	return container
}

func (h *deployHarness) deployExpectingFailure(code string) models.Deployment {
	h.t.Helper()
	deployment := h.runDeploy()
	if deployment.Status != models.DeploymentFailed || deployment.ErrorMessage != code {
		h.t.Fatalf("deploy %s finished %s (%q), want %s (%q)", deployment.ID, deployment.Status, deployment.ErrorMessage, models.DeploymentFailed, code)
	}
	return deployment
}

func (h *deployHarness) assertServing(d deployed, version, commit string) {
	h.t.Helper()
	if body, err := get(d.container.HostPort); err != nil || body != version {
		h.t.Errorf("port %d answered %q, error %v; want %q", d.container.HostPort, body, err, version)
	}
	if d.deployment.CommitHash != commit {
		h.t.Errorf("deployed commit = %s, want %s", d.deployment.CommitHash, commit)
	}
	if !strings.HasPrefix(d.deployment.CommitMessage, "Update ") {
		h.t.Errorf("deployed commit message = %q, want the first line of the commit", d.deployment.CommitMessage)
	}
	inspection, err := docker.InspectManagedContainer(h.ctx, h.docker, d.container.DockerContainerID)
	if err != nil {
		h.t.Errorf("inspect container: %v", err)
	} else if !inspection.Running {
		h.t.Errorf("container is %s, want running", inspection.Status)
	}
	binding, err := h.store.GetServiceEnvironment(h.ctx, h.target.Service.ID, h.target.Environment.ID)
	if err != nil {
		h.t.Fatal(err)
	}
	if binding.ActiveDeploymentID != d.deployment.ID {
		h.t.Errorf("active_deployment_id = %s, want %s", binding.ActiveDeploymentID, d.deployment.ID)
	}
}

func (h *deployHarness) assertRetired(d deployed) {
	h.t.Helper()
	eventually(h.t, "the previous container to be removed", func() error {
		row, err := h.store.GetContainerByDeploymentID(h.ctx, d.deployment.ID)
		if err == nil && row.Status != "REMOVED" {
			err = fmt.Errorf("container row = %s", row.Status)
		}
		return err
	})
	if _, err := docker.InspectManagedContainer(h.ctx, h.docker, d.container.DockerContainerID); !docker.IsNotFound(err) {
		h.t.Errorf("previous container still exists (inspect error: %v)", err)
	}
	if body, err := get(d.container.HostPort); err == nil {
		h.t.Errorf("previous port %d still answers %q", d.container.HostPort, body)
	}
}

func (h *deployHarness) assertOnlyContainer(d deployed) {
	h.t.Helper()
	ids, err := h.serviceContainerIDs(h.ctx)
	if err != nil {
		h.t.Fatal(err)
	}
	if len(ids) != 1 || ids[0] != d.container.DockerContainerID {
		h.t.Errorf("service containers = %v, want only %s", ids, d.container.DockerContainerID)
	}
}

// serviceContainerIDs finds containers by service id label rather than by
// database row, so it also sees one that a failed deploy never recorded.
func (h *deployHarness) serviceContainerIDs(ctx context.Context) ([]string, error) {
	containers, err := h.docker.ContainerList(ctx, mobyclient.ContainerListOptions{
		All:     true,
		Filters: mobyclient.Filters{}.Add("label", docker.ServiceIDLabel+"="+h.target.Service.ID),
	})
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(containers.Items))
	for _, item := range containers.Items {
		ids = append(ids, item.ID)
	}
	return ids, nil
}

// removeDockerResources deletes only what this run created.
func (h *deployHarness) removeDockerResources() {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	ids, err := h.serviceContainerIDs(ctx)
	if err != nil {
		h.t.Errorf("list containers to clean up: %v", err)
	}
	for _, id := range ids {
		if err := docker.StopAndRemove(ctx, h.docker, id); err != nil {
			h.t.Errorf("clean up container: %v", err)
		}
	}
	if _, err := docker.RemoveEnvironmentNetworkIfEmpty(ctx, h.docker, h.target.Environment.ID); err != nil {
		h.t.Errorf("clean up network: %v", err)
	}
	slug := git.WorktreeDir(services.DeployLockKey(h.target.Service.ID, h.target.Environment.ID), h.repoDir, "main")
	images, err := docker.ListImagesByRepoPrefix(ctx, h.docker, "hostforge/"+slug)
	if err != nil {
		h.t.Errorf("list images to clean up: %v", err)
	}
	for _, image := range images {
		for _, tag := range image.RepoTags {
			if err := docker.RemoveImage(ctx, h.docker, tag); err != nil {
				h.t.Errorf("clean up image: %v", err)
			}
		}
	}
}

func get(port int) (string, error) {
	client := &http.Client{Timeout: 5 * time.Second}
	response, err := client.Get("http://127.0.0.1:" + strconv.Itoa(port) + "/")
	if err != nil {
		return "", err
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	return strings.TrimSpace(string(body)), err
}
