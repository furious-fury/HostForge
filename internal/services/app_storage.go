package services

import (
	"context"
	"database/sql"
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
		volume := repository.AppVolume{Name: "hostforge-app-" + folder.ID + "-" + job.environmentID(), StorageID: folder.ID, EnvironmentID: job.environmentID()}
		if err := store.SaveAppVolume(ctx, volume); err != nil {
			return nil, err
		}
		if err := docker.EnsureAppVolume(ctx, dockerClient, volume.Name, map[string]string{
			docker.ServiceIDLabel: job.serviceID(), docker.EnvironmentIDLabel: job.environmentID(),
		}); err != nil {
			return nil, err
		}
		volumes = append(volumes, docker.VolumeMount{Name: volume.Name, Path: folder.Path})
	}
	return volumes, nil
}

// pauseForStorage stops the version that runs now when it has the same files as
// the new one. Two versions that write to one SQLite file can break it. The
// returned function starts the old version again, for a deploy that fails.
func pauseForStorage(ctx context.Context, log *slog.Logger, store *repository.Store, dockerClient *mobyclient.Client, job DeployJob, volumes []docker.VolumeMount) (resume func(), err error) {
	resume = func() {}
	if len(volumes) == 0 {
		return resume, nil
	}
	binding, err := store.GetServiceEnvironment(ctx, job.serviceID(), job.environmentID())
	if err != nil || binding.ActiveDeploymentID == "" {
		return resume, err
	}
	old, err := store.GetContainerByDeploymentID(ctx, binding.ActiveDeploymentID)
	if errors.Is(err, sql.ErrNoRows) {
		return resume, nil
	}
	if err != nil {
		return resume, err
	}
	shares, err := docker.UsesVolume(ctx, dockerClient, old.DockerContainerID, volumes)
	if err != nil || !shares {
		return resume, err
	}
	runtime, err := docker.InspectApp(ctx, dockerClient, old.DockerContainerID)
	if err != nil || runtime.State == docker.AppStopped || runtime.State == docker.AppMissing {
		return resume, err
	}
	resume = func() {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
		defer cancel()
		if err := docker.StartContainer(ctx, dockerClient, old.DockerContainerID); err != nil {
			log.Error("could not start the old version again", "docker_container_id", ShortID(old.DockerContainerID), "error", err)
			return
		}
		log.Info("started the old version again", "docker_container_id", ShortID(old.DockerContainerID))
	}
	if err := docker.StopContainer(ctx, dockerClient, old.DockerContainerID); err != nil {
		// Docker may have stopped it and only the answer got lost.
		resume()
		return func() {}, fmt.Errorf("stop the old version: %w", err)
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
// and that HostForge could not start again, because it ended in the middle.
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
		if len(folders) == 0 {
			continue
		}
		log := log.With("service_id", target.ServiceID, "environment_id", target.EnvironmentID)
		runtime, err := docker.InspectApp(ctx, dockerClient, target.DockerContainerID)
		if err != nil {
			return err
		}
		if runtime.State != docker.AppStopped {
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
