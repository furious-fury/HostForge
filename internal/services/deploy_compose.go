package services

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"maps"
	"os"
	"path"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strings"
	"time"

	"github.com/furious-fury/HostForge/internal/builder"
	"github.com/furious-fury/HostForge/internal/compose"
	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/models"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/moby/moby/api/types/container"
	mobyclient "github.com/moby/moby/client"
)

// ComposeRuntime is the deploy runtime of an app that runs with Docker Compose.
const ComposeRuntime = "compose"

const (
	// partReadyTimeout is how long a part can take to become healthy or to do
	// its work, while another one waits for it.
	partReadyTimeout = 10 * time.Minute
	// partSettleTimeout is how long the other parts can still fail and start
	// again once the app answers.
	partSettleTimeout = 45 * time.Second
	// partUpFor is how long a part must run before it counts as good. One that
	// failed before needs longer.
	partUpFor          = 3 * time.Second
	restartedPartUpFor = 10 * time.Second
	partPollInterval   = time.Second
	failedPartLines    = 30
)

// composeDeploy runs the parts of one deployment.
type composeDeploy struct {
	log    *slog.Logger
	cfg    *config.Config
	store  *repository.Store
	docker *mobyclient.Client
	job    DeployJob
	out    io.Writer

	app        compose.App
	public     string
	publicPort int
	hostPort   int
	// images has the image of each part.
	images  map[string]string
	started []startedPart
}

type startedPart struct {
	compose.Part
	containerID, rowID string
}

func (d *composeDeploy) logf(format string, args ...any) {
	_, _ = fmt.Fprintf(d.out, "hostforge: "+format+"\n", args...)
}

// load reads the Compose file of the checked-out code.
func (d *composeDeploy) load(ctx context.Context, variables map[string]string) error {
	repo, err := os.OpenRoot(d.job.Worktree)
	if err != nil {
		return err
	}
	defer repo.Close()
	readFile := func(name string) ([]byte, error) { return readRepositoryFile(repo, name) }
	name, content, err := FindComposeFile(readFile, d.job.Target.Service.RootDirectory, d.job.Target.Service.ComposeFile)
	if err != nil {
		return err
	}
	d.logf("reading %s", name)
	d.app, err = compose.Load(ctx, name, content, compose.Options{Vars: variables, ReadFile: readFile})
	if err != nil {
		return err
	}
	for _, name := range d.app.Needs {
		d.logf("warning: the file uses ${%s}, but this app has no variable with that name", name)
	}
	suggested, _ := d.app.Suggest()
	d.public = d.job.Target.Service.PublicPart
	if d.public == "" {
		d.public = suggested
	}
	if _, ok := d.app.Part(d.public); !ok {
		return fmt.Errorf("the address goes to part %q, but the file has no part with that name. Choose another part in the settings of the app", d.public)
	}
	for _, part := range d.app.Parts {
		if part.Build == nil {
			continue
		}
		// os.Root follows no link that leads out of the repository.
		if info, err := repo.Stat(part.Build.Context); err != nil || !info.IsDir() {
			return fmt.Errorf("%s: folder %q is not in the repository", part.Name, part.Build.Context)
		}
		if info, err := repo.Stat(part.Build.Dockerfile); err != nil || !info.Mode().IsRegular() {
			return fmt.Errorf("%s: %q is not in the repository. A part with \"build\" needs a Dockerfile", part.Name, part.Build.Dockerfile)
		}
	}
	return nil
}

func readRepositoryFile(repo *os.Root, name string) ([]byte, error) {
	file, err := repo.Open(name)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	content, err := io.ReadAll(io.LimitReader(file, compose.MaxFileBytes+1))
	if err == nil && len(content) > compose.MaxFileBytes {
		err = fmt.Errorf("%s is larger than 1 MB", name)
	}
	return content, err
}

// ErrNoComposeFile says that the folder has no file that Docker Compose reads.
var ErrNoComposeFile = errors.New("no_compose_file")

// FindComposeFile reads the Compose file in a folder of a repository. Without a
// file, it looks for the names that Docker Compose knows.
func FindComposeFile(readFile func(string) ([]byte, error), rootDirectory, file string) (name string, content []byte, err error) {
	folder := path.Clean(filepath.ToSlash(strings.TrimSpace(rootDirectory)))
	names := compose.FileNames
	if file != "" {
		names = []string{file}
	}
	for _, candidate := range names {
		name = path.Join(folder, candidate)
		content, err = readFile(name)
		if !errors.Is(err, fs.ErrNotExist) {
			return name, content, err
		}
	}
	return "", nil, fmt.Errorf("%w: looked for %s", ErrNoComposeFile, strings.Join(names, ", "))
}

// build makes the images of the parts from the code, and pulls the others.
func (d *composeDeploy) build(ctx context.Context, secrets map[string]string) error {
	d.images = map[string]string{}
	var dockerfiles builder.Builder
	pulled := map[string]bool{}
	for i, part := range d.app.Parts {
		if part.Build == nil {
			if !pulled[part.Image] {
				d.logf("%s: pulling %s", part.Name, part.Image)
				usedOld, err := docker.PullLatest(ctx, d.docker, part.Image)
				if err != nil {
					return fmt.Errorf("%s: %w", part.Name, err)
				}
				if usedOld != nil {
					d.logf("%s: using the image that is on the server: %v", part.Name, usedOld)
				}
				pulled[part.Image] = true
			}
			d.images[part.Name] = part.Image
			continue
		}
		// An app and its worker often have the same image.
		if same := slices.IndexFunc(d.app.Parts[:i], func(other compose.Part) bool { return reflect.DeepEqual(other.Build, part.Build) }); same >= 0 {
			d.images[part.Name] = d.images[d.app.Parts[same].Name]
			d.logf("%s: using the image of %s", part.Name, d.app.Parts[same].Name)
			continue
		}
		if dockerfiles == nil {
			var err error
			if dockerfiles, err = newDockerfileBuilder(d.cfg, d.docker); err != nil {
				return err
			}
		}
		image := partImageRef(d.job.ImageRef, part.Name)
		d.logf("%s: building %s", part.Name, part.Build.Dockerfile)
		_, err := dockerfiles.Build(ctx, builder.Request{
			Worktree:     filepath.Join(d.job.Worktree, filepath.FromSlash(part.Build.Context)),
			Dockerfile:   filepath.Join(d.job.Worktree, filepath.FromSlash(part.Build.Dockerfile)),
			Target:       part.Build.Target,
			BuildArgs:    part.Build.Args,
			ImageRef:     image,
			Platform:     runtime.GOOS + "/" + runtime.GOARCH,
			CacheKey:     d.job.serviceID() + "-" + part.Name,
			BuildSecrets: secrets,
		}, func(event builder.Event) { d.logf("%s: %s", part.Name, event.Message) })
		if err != nil {
			return fmt.Errorf("%s: %w", part.Name, err)
		}
		d.images[part.Name] = image
	}
	return nil
}

// partImageRef is the image of one part. deployImageOf turns it back.
func partImageRef(imageRef, part string) string { return imageRef + "." + part }

// deployImageOf returns the image ref of the deployment that a tag belongs to.
func deployImageOf(tag string) string {
	repo, version, _ := strings.Cut(tag, ":")
	version, _, _ = strings.Cut(version, ".")
	return repo + ":" + version
}

// prepareStorage makes the volumes of the parts. The names of the Compose file
// show up as storage of the app.
func (d *composeDeploy) prepareStorage(ctx context.Context) (map[string]docker.VolumeMount, error) {
	folders, err := d.store.ListAppStorage(ctx, d.job.serviceID())
	if err != nil {
		return nil, err
	}
	known := map[string]repository.AppStorage{}
	for _, folder := range folders {
		known[folder.Path] = folder
	}
	volumes := map[string]docker.VolumeMount{}
	for _, part := range d.app.Parts {
		for _, mount := range part.Mounts {
			if _, done := volumes[mount.Volume]; done || mount.Volume == "" {
				continue
			}
			folder, ok := known[mount.Volume]
			if !ok {
				if folder, err = d.store.AddAppStorage(ctx, d.job.serviceID(), mount.Volume); err != nil {
					return nil, err
				}
			}
			if volumes[mount.Volume], err = prepareAppVolume(ctx, d.store, d.docker, d.job, folder); err != nil {
				return nil, err
			}
		}
	}
	return volumes, nil
}

// start runs the parts in their order, and returns the container that gets the
// address.
func (d *composeDeploy) start(ctx context.Context, volumes map[string]docker.VolumeMount) (string, error) {
	settings, err := ServerSettings(ctx, d.store, d.cfg)
	if err != nil {
		return "", err
	}
	target := d.job.Target
	if err := docker.CreateAppNetwork(ctx, d.docker, target.Application.ID, d.job.environmentID(), d.job.Deployment.ID); err != nil {
		return "", err
	}
	publicID := ""
	for _, part := range d.app.Parts {
		for _, dependency := range part.DependsOn {
			if err := d.waitFor(ctx, part.Name, dependency); err != nil {
				if ctx.Err() != nil || dependency.Required {
					return "", err
				}
				d.logf("%s: %v. It is not required, so the deploy goes on", part.Name, err)
			}
		}
		options := docker.PartOptions{
			ImageRef: d.images[part.Name], ContainerName: d.job.ContainerName + "-" + part.Name,
			NetworkName: docker.AppNetworkName(d.job.Deployment.ID), Aliases: append([]string{part.Name}, part.Aliases...),
			Labels: map[string]string{
				docker.ManagedLabel: "true", docker.ResourceTypeLabel: "application-container",
				docker.ApplicationIDLabel: target.Application.ID, docker.EnvironmentIDLabel: d.job.environmentID(),
				docker.ServiceIDLabel: d.job.serviceID(), docker.DeploymentIDLabel: d.job.Deployment.ID,
			},
			Command: part.Command, Entrypoint: part.Entrypoint, WorkingDir: part.WorkingDir, User: part.User,
			Tmpfs: part.Tmpfs, Health: partHealth(part.Health), Restart: startPolicy(part),
			Init: part.Init, TTY: part.TTY, ReadOnly: part.ReadOnly, ShmBytes: part.ShmBytes,
			StopSignal: part.StopSignal, StopSeconds: part.StopSeconds, DropCapabilities: part.DropCapabilities,
			MemoryLimitBytes: settings.AppMemoryBytes, CPULimitMillis: settings.AppCPUMillis,
			PidsLimit: d.cfg.AppContainerPidsLimit, MaxLogBytes: settings.AppLogBytes,
		}
		for _, mount := range part.Mounts {
			options.Volumes = append(options.Volumes, docker.VolumeMount{Name: volumes[mount.Volume].Name, Path: mount.Path, ReadOnly: mount.ReadOnly})
		}
		env := maps.Clone(part.Env)
		row := repository.AttachContainerInput{DeploymentID: d.job.Deployment.ID, Part: part.Name, Status: "RUNNING"}
		if part.Name == d.public {
			options.HostPort, options.ContainerPort = d.hostPort, d.publicPort
			row.HostPort, row.InternalPort = d.hostPort, d.publicPort
			if env["PORT"] == "" {
				env["PORT"] = fmt.Sprint(d.publicPort)
			}
		}
		for _, key := range slices.Sorted(maps.Keys(env)) {
			options.Env = append(options.Env, key+"="+env[key])
		}

		containerID, err := docker.RunPart(ctx, d.docker, options)
		if err != nil {
			return "", fmt.Errorf("%s: %w", part.Name, err)
		}
		row.DockerContainerID = containerID
		saved, err := d.store.AttachContainer(ctx, row)
		if err != nil {
			_ = docker.StopAndRemovePart(context.WithoutCancel(ctx), d.docker, containerID)
			return "", err
		}
		d.started = append(d.started, startedPart{Part: part, containerID: containerID, rowID: saved.ID})
		d.logf("%s: started", part.Name)
		if part.Name == d.public {
			publicID = containerID
		}
	}
	return publicID, nil
}

// startPolicy says when Docker starts a part again while the deploy runs. A
// file without "restart" can mean both a server and a small job, so settle
// decides that.
func startPolicy(part compose.Part) container.RestartPolicy {
	name, count, _ := strings.Cut(part.Restart, ":")
	switch name {
	case "":
		if part.Awaited {
			return container.RestartPolicy{Name: container.RestartPolicyDisabled}
		}
		return container.RestartPolicy{Name: container.RestartPolicyOnFailure}
	case "no":
		return container.RestartPolicy{Name: container.RestartPolicyDisabled}
	case "on-failure":
		policy := container.RestartPolicy{Name: container.RestartPolicyOnFailure}
		_, _ = fmt.Sscan(count, &policy.MaximumRetryCount)
		return policy
	default:
		return container.RestartPolicy{Name: container.RestartPolicyUnlessStopped}
	}
}

func partHealth(health *compose.Health) *container.HealthConfig {
	if health == nil {
		return nil
	}
	return &container.HealthConfig{
		Test: health.Test, Interval: health.Interval, Timeout: health.Timeout,
		StartPeriod: health.StartPeriod, StartInterval: health.StartInterval, Retries: health.Retries,
	}
}

func (d *composeDeploy) waitFor(ctx context.Context, waiting string, dependency compose.Dependency) error {
	i := slices.IndexFunc(d.started, func(part startedPart) bool { return part.Name == dependency.Part })
	if i < 0 || dependency.Condition == "" || dependency.Condition == compose.Started {
		return nil
	}
	part := d.started[i]
	want := "healthy"
	if dependency.Condition == compose.Finished {
		want = "finished"
	}
	d.logf("%s: waiting until %s is %s", waiting, part.Name, want)
	ctx, cancel := context.WithTimeout(ctx, partReadyTimeout)
	defer cancel()
	for {
		state, err := docker.InspectPart(ctx, d.docker, part.containerID)
		if err != nil {
			return fmt.Errorf("look at %s: %w", part.Name, err)
		}
		switch {
		case dependency.Condition == compose.Finished && state.State == docker.AppFinished:
			return nil
		case dependency.Condition == compose.Healthy && state.Health == "healthy":
			return nil
		case dependency.Condition == compose.Healthy && state.State == docker.AppRunning && state.Health == "":
			return fmt.Errorf("%s has no health check, so %s cannot wait for it", part.Name, waiting)
		case state.Health == "unhealthy", state.State == docker.AppStopped, state.State == docker.AppMissing, state.State == docker.AppFinished:
			d.showLog(ctx, part)
			return fmt.Errorf("%s did not become %s. %s", part.Name, want, partProblem(state))
		}
		select {
		case <-ctx.Done():
			d.showLog(context.WithoutCancel(ctx), part)
			return fmt.Errorf("%s did not become %s in time: %w", part.Name, want, ctx.Err())
		case <-time.After(partPollInterval):
		}
	}
}

func partProblem(state docker.PartState) string {
	switch {
	case state.OutOfMemory:
		return "It ran out of memory."
	case state.State == docker.AppCrashing && state.UpFor > 0:
		return "It keeps crashing."
	case state.State == docker.AppStopped, state.State == docker.AppCrashing:
		return fmt.Sprintf("It ended with exit code %d.", state.ExitCode)
	case state.State == docker.AppFinished:
		return "It ended."
	case state.State == docker.AppMissing:
		return "Its container is gone."
	default:
		return "Its health check failed."
	}
}

// settle checks the parts without an address once the app answers. A part can
// fail a few times first, while it waits for a database.
func (d *composeDeploy) settle(ctx context.Context) error {
	deadline := time.Now().Add(partSettleTimeout)
	waiting := slices.Clone(d.started)
	for {
		var failed startedPart
		var problem error
		var still []startedPart
		for _, part := range waiting {
			state, err := docker.InspectPart(ctx, d.docker, part.containerID)
			if err != nil {
				return fmt.Errorf("look at %s: %w", part.Name, err)
			}
			switch {
			case state.State == docker.AppFinished:
				if err := d.store.UpdateContainerStatus(ctx, part.rowID, "FINISHED"); err != nil {
					return err
				}
				d.logf("%s: finished", part.Name)
			case state.State == docker.AppRunning && state.UpFor >= partUpFor, state.State == docker.AppCrashing && state.UpFor >= restartedPartUpFor:
				if part.Restart == "" && !part.Awaited {
					if err := docker.KeepRunning(ctx, d.docker, part.containerID); err != nil {
						return err
					}
				}
			default:
				still = append(still, part)
				failed, problem = part, fmt.Errorf("%s does not run. %s", part.Name, partProblem(state))
			}
		}
		if len(still) == 0 {
			return nil
		}
		if time.Now().After(deadline) {
			d.showLog(ctx, failed)
			return problem
		}
		waiting = still
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(partPollInterval):
		}
	}
}

// showLog puts the last lines of a part into the log of the deploy. The part
// is removed after this, and its log with it.
func (d *composeDeploy) showLog(ctx context.Context, part startedPart) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	d.logf("the last lines of %s:", part.Name)
	_ = docker.StreamContainerLogs(ctx, d.docker, part.containerID, docker.LogStreamOptions{Tail: fmt.Sprint(failedPartLines)}, d.out)
}

func (d *composeDeploy) showPublicLog(ctx context.Context) {
	if i := slices.IndexFunc(d.started, func(part startedPart) bool { return part.Name == d.public }); i >= 0 {
		d.showLog(ctx, d.started[i])
	}
}

// cleanup removes everything that this deploy started, last part first. Like
// cleanupCandidateContainer, it also works after a cancel.
func (d *composeDeploy) cleanup(ctx context.Context, reason string) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Minute)
	defer cancel()
	for _, part := range slices.Backward(d.started) {
		log := d.log.With("reason", reason, "part", part.Name, "docker_container_id", ShortID(part.containerID))
		if err := docker.StopAndRemovePart(ctx, d.docker, part.containerID); err != nil {
			log.Warn("failed to remove part", "error", err)
			continue
		}
		if err := d.store.UpdateContainerStatus(ctx, part.rowID, "REMOVED"); err != nil {
			log.Warn("failed to mark part removed", "error", err)
		}
	}
	d.started = nil
	if err := docker.RemoveAppNetwork(ctx, d.docker, d.job.Deployment.ID); err != nil {
		// The next cleanup of the server removes it.
		d.log.Warn("failed to remove app network", "error", err)
	}
}

// removeUnusedAppNetworks removes the private networks of deployments whose
// containers are gone. Docker has room for only about 30 networks.
func removeUnusedAppNetworks(ctx context.Context, log *slog.Logger, store *repository.Store, dockerClient *mobyclient.Client) {
	deployments, err := docker.AppNetworks(ctx, dockerClient)
	if err != nil {
		log.Warn("list app networks failed", "error", err)
		return
	}
	for _, id := range deployments {
		used, err := store.DeploymentHasContainers(ctx, id)
		if err == nil && !used {
			err = docker.RemoveAppNetwork(ctx, dockerClient, id)
		}
		if err != nil {
			log.Warn("remove app network failed", "deployment_id", id, "error", err)
		}
	}
}

// removeDeployContainer removes one container of an app.
func removeDeployContainer(ctx context.Context, dockerClient *mobyclient.Client, containerID, part string) error {
	if part != "" {
		return docker.StopAndRemovePart(ctx, dockerClient, containerID)
	}
	return docker.StopAndRemove(ctx, dockerClient, containerID)
}

// partsOf returns the containers of a deployment that a stop or a restart
// concerns. A part that did its work stays as it is.
func partsOf(ctx context.Context, store *repository.Store, deploymentID string) ([]models.Container, error) {
	containers, err := store.ListDeploymentContainers(ctx, deploymentID)
	return slices.DeleteFunc(containers, func(item models.Container) bool { return item.Status == "FINISHED" }), err
}
