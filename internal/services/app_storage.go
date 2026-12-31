package services

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"path"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
	mobyclient "github.com/moby/moby/client"
)

// ErrInvalidStoragePath says that an app cannot keep files in a folder.
var ErrInvalidStoragePath = errors.New("invalid_storage_path")

var storagePath = regexp.MustCompile(`^(/[A-Za-z0-9_.-]+)+$`)

// Folders that Linux or the image needs. Railpack keeps its tools in /mise.
// Storage would hide what is there.
var systemFolders = []string{"/bin", "/boot", "/dev", "/etc", "/lib", "/lib32", "/lib64", "/mise", "/proc", "/run", "/sbin", "/sys", "/tmp", "/usr"}

// CleanStoragePath checks where an app wants to keep files, and returns the
// path in its short form.
//
// /app itself is refused: Railpack puts the code there. A volume takes the
// code of the first deploy, and every later deploy would run that old code.
func CleanStoragePath(value string) (string, error) {
	value = strings.TrimRight(strings.TrimSpace(value), "/")
	if !storagePath.MatchString(value) || path.Clean(value) != value || value == "/app" {
		return "", ErrInvalidStoragePath
	}
	if slices.ContainsFunc(systemFolders, func(folder string) bool { return value == folder || strings.HasPrefix(value, folder+"/") }) {
		return "", ErrInvalidStoragePath
	}
	return value, nil
}

// prepareAppStorage makes the volumes that the new container of an app needs.
func prepareAppStorage(ctx context.Context, store *repository.Store, dockerClient *mobyclient.Client, job DeployJob) ([]docker.VolumeMount, error) {
	folders, err := store.ListAppStorage(ctx, job.serviceID())
	if err != nil {
		return nil, err
	}
	var volumes []docker.VolumeMount
	for _, folder := range folders {
		// What does not start with / is a volume name from when the app ran with
		// Docker Compose.
		if !strings.HasPrefix(folder.Path, "/") {
			continue
		}
		volume, err := prepareAppVolume(ctx, store, dockerClient, job, folder)
		if err != nil {
			return nil, err
		}
		volumes = append(volumes, volume)
	}
	return volumes, nil
}

func prepareAppVolume(ctx context.Context, store *repository.Store, dockerClient *mobyclient.Client, job DeployJob, folder repository.AppStorage) (docker.VolumeMount, error) {
	volume := repository.AppVolume{Name: "hostforge-app-" + folder.ID + "-" + job.environmentID(), StorageID: folder.ID, EnvironmentID: job.environmentID()}
	if err := store.SaveAppVolume(ctx, volume); err != nil {
		return docker.VolumeMount{}, err
	}
	if err := docker.EnsureAppVolume(ctx, dockerClient, volume.Name, map[string]string{
		docker.ServiceIDLabel: job.serviceID(), docker.EnvironmentIDLabel: job.environmentID(),
	}); err != nil {
		return docker.VolumeMount{}, err
	}
	return docker.VolumeMount{Name: volume.Name, Path: folder.Path}, nil
}

// pauseForStorage stops the version that runs now when it has the files that a
// deploy or a restore needs for itself. Two versions that write to one SQLite
// file can break it. The returned function starts the old version again.
func pauseForStorage(ctx context.Context, log *slog.Logger, store *repository.Store, dockerClient *mobyclient.Client, serviceID, environmentID string, volumes []docker.VolumeMount) (resume func(), err error) {
	resume = func() {}
	if len(volumes) == 0 {
		return resume, nil
	}
	binding, err := store.GetServiceEnvironment(ctx, serviceID, environmentID)
	if err != nil || binding.ActiveDeploymentID == "" {
		return resume, err
	}
	old, err := partsOf(ctx, store, binding.ActiveDeploymentID)
	if err != nil {
		return resume, err
	}
	shares := false
	for _, container := range old {
		uses, err := docker.UsesVolume(ctx, dockerClient, container.DockerContainerID, volumes)
		if err != nil {
			return resume, err
		}
		shares = shares || uses
	}
	if !shares {
		return resume, nil
	}
	// All parts stop, also those without files: without its database, an app
	// would only answer with errors.
	var stopped []string
	resume = func() {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Minute)
		defer cancel()
		for _, id := range slices.Backward(stopped) {
			if err := docker.StartContainer(ctx, dockerClient, id); err != nil {
				log.Error("could not start the old version again", "docker_container_id", ShortID(id), "error", err)
				continue
			}
			log.Info("started the old version again", "docker_container_id", ShortID(id))
		}
	}
	for _, container := range slices.Backward(old) {
		runtime, err := docker.InspectApp(ctx, dockerClient, container.DockerContainerID)
		if err == nil {
			if runtime.State != docker.AppRunning && runtime.State != docker.AppCrashing {
				continue
			}
			// Docker may stop it when only the answer gets lost.
			stopped = append(stopped, container.DockerContainerID)
			err = docker.StopContainer(ctx, dockerClient, container.DockerContainerID)
		}
		if err != nil {
			resume()
			return func() {}, fmt.Errorf("stop the old version: %w", err)
		}
	}
	return resume, nil
}

// refuseWhilePaused stops a restart of an app that a deploy may have paused.
// It would put two versions on the same files.
func refuseWhilePaused(ctx context.Context, store *repository.Store, serviceID, environmentID string) error {
	folders, err := store.ListAppStorage(ctx, serviceID)
	if err != nil || len(folders) == 0 {
		return err
	}
	deploying, err := store.ServiceIsDeploying(ctx, serviceID, environmentID)
	if err != nil {
		return err
	}
	if deploying {
		return ErrCode("service_deploying", errors.New("a deploy of this app runs now"))
	}
	return nil
}

// StartAppsAfterBrokenDeploy starts the apps with storage that a deploy stopped
// and that HostForge could not start again, because it ended in the middle. It
// also starts the parts of Docker Compose apps that Docker leaves off after a
// restart of the server, because of their restart rule.
// Call it before the first deploy can run.
func StartAppsAfterBrokenDeploy(ctx context.Context, log *slog.Logger, store *repository.Store, dockerClient *mobyclient.Client) error {
	targets, err := store.ListActiveServiceMetricTargets(ctx)
	if err != nil {
		return err
	}
	for _, target := range targets {
		folders, err := store.ListAppStorage(ctx, target.ServiceID)
		if err != nil {
			return err
		}
		if len(folders) == 0 && target.Part == "" {
			continue
		}
		log := log.With("service_id", target.ServiceID, "environment_id", target.EnvironmentID)
		runtime, err := docker.InspectApp(ctx, dockerClient, target.DockerContainerID)
		if err != nil {
			return err
		}
		// A part that did its work is not in the list any more.
		if runtime.State != docker.AppStopped && runtime.State != docker.AppFinished {
			continue
		}
		if err := docker.StartContainer(ctx, dockerClient, target.DockerContainerID); err != nil {
			log.Error("could not start an app that a deploy stopped", "error", err)
			continue
		}
		log.Info("started an app that a deploy stopped")
	}
	return nil
}

// RemoveDeletedAppVolumes deletes the files of folders that the operator
// removed, and of deleted apps. A volume that a container still has waits for
// the next call.
func RemoveDeletedAppVolumes(ctx context.Context, log *slog.Logger, store *repository.Store, dockerClient *mobyclient.Client) (removed int, err error) {
	volumes, err := store.RemovedAppVolumes(ctx)
	if err != nil {
		return 0, err
	}
	for _, volume := range volumes {
		gone, removeErr := docker.RemoveAppVolume(ctx, dockerClient, volume.Name)
		if removeErr == nil && gone {
			removeErr = store.ForgetAppVolume(ctx, volume.Name)
		}
		if removeErr != nil {
			err = errors.Join(err, removeErr)
			continue
		}
		if gone {
			removed++
			log.Info("deleted app storage", "volume", volume.Name)
		}
	}
	return removed, err
}
