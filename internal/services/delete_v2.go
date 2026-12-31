package services

import (
	"context"
	"errors"
	"log/slog"
	"slices"
	"strings"

	"github.com/furious-fury/HostForge/internal/builder"
	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/models"
	"github.com/furious-fury/HostForge/internal/repository"
	mobyclient "github.com/moby/moby/client"
)

type DeleteRuntimeResult struct{}

// notifyCaddyAfterDelete asks the reconciler to converge after a delete
// removes routes. Gated the same way the old synchronous sync was: an
// operator can opt out of auto-sync on every mutation. Never fails -- Notify
// cannot error, and routing is eventually consistent (ADR-0002 §6.1), so a
// delete's HTTP response no longer carries a routing_warning: there is
// nothing synchronous left to report a warning about.
func notifyCaddyAfterDelete(cfg *config.Config, routeNotifier RouteNotifier) {
	if routeNotifier == nil || (!cfg.SyncCaddy && !cfg.DomainSyncAfterMutate) {
		return
	}
	routeNotifier.Notify()
}

func cleanupServiceRuntime(ctx context.Context, log *slog.Logger, store *repository.Store, dockerClient *mobyclient.Client, serviceID string) error {
	service, err := store.GetService(ctx, serviceID)
	if err != nil {
		return err
	}
	if service.ServiceType != "application" {
		return ErrCode("database_service_delete_requires_retention", errors.New("database services require the retained-volume deletion workflow"))
	}
	if dockerClient != nil {
		if err := docker.RemoveScheduledJobs(ctx, dockerClient, serviceID); err != nil {
			return ErrCode("delete_container_failed", err)
		}
	}
	deployments, err := store.ListServiceDeployments(ctx, serviceID, "", 500)
	if err != nil {
		return ErrCode("delete_deployments_lookup_failed", err)
	}
	type runtimeArtifact struct {
		containerID string
		part        string
		imageRef    string
	}
	artifacts := make([]runtimeArtifact, 0, len(deployments))
	seenContainers := map[string]struct{}{}
	for _, deployment := range deployments {
		containers, err := store.ListDeploymentContainers(ctx, deployment.ID)
		if err != nil {
			return ErrCode("delete_container_lookup_failed", err)
		}
		// The last part goes first, so that a database outlives its app.
		for _, container := range slices.Backward(containers) {
			containerID := strings.TrimSpace(container.DockerContainerID)
			if _, seen := seenContainers[containerID]; seen || containerID == "" {
				continue
			}
			seenContainers[containerID] = struct{}{}
			artifacts = append(artifacts, runtimeArtifact{containerID: containerID, part: container.Part, imageRef: strings.TrimSpace(deployment.ImageRef)})
		}
	}
	if len(artifacts) == 0 {
		return nil
	}
	client := dockerClient
	for _, artifact := range artifacts {
		if err := removeDeployContainer(ctx, client, artifact.containerID, artifact.part); err != nil {
			return ErrCode("delete_container_failed", err)
		}
		if artifact.imageRef != "" && artifact.part == "" {
			if err := docker.RemoveImage(ctx, client, artifact.imageRef); err != nil && log != nil {
				log.Warn("failed to remove service image during delete", "service_id", serviceID, "image", artifact.imageRef, "error", err)
			}
		}
	}
	removePartImages(ctx, log, dockerClient, deployments)
	return nil
}

// removePartImages deletes the images that a Docker Compose app built. What
// fails here goes with the next cleanup of the server.
func removePartImages(ctx context.Context, log *slog.Logger, dockerClient *mobyclient.Client, deployments []models.Deployment) {
	for _, deployment := range deployments {
		if deployment.BuilderKind != string(builder.KindCompose) {
			continue
		}
		images, err := docker.ListImagesByRepoPrefix(ctx, dockerClient, deployment.ImageRef+".")
		for _, image := range images {
			for _, tag := range image.RepoTags {
				if _, removeErr := docker.RemoveImageIfUnused(ctx, dockerClient, tag); removeErr != nil {
					err = removeErr
				}
			}
		}
		if err != nil && log != nil {
			log.Warn("failed to remove the images of an app", "deployment_id", deployment.ID, "error", err)
		}
	}
}

// deleteStorageAfterApp frees the disk at once. What fails here stays recorded,
// and the next cleanup tries again.
func deleteStorageAfterApp(ctx context.Context, log *slog.Logger, store *repository.Store, dockerClient *mobyclient.Client) {
	if dockerClient == nil {
		return
	}
	if _, err := RemoveDeletedAppVolumes(ctx, log, store, dockerClient); err != nil && log != nil {
		log.Warn("delete app storage failed", "error", err)
	}
	removeUnusedAppNetworks(ctx, log, store, dockerClient)
}

func DeleteServiceAndRuntime(ctx context.Context, log *slog.Logger, cfg *config.Config, store *repository.Store, dockerClient *mobyclient.Client, serviceID string, routeNotifier RouteNotifier) (DeleteRuntimeResult, error) {
	service, err := store.GetService(ctx, serviceID)
	if err != nil {
		return DeleteRuntimeResult{}, err
	}
	if service.ServiceType != "application" {
		return DeleteRuntimeResult{}, ErrCode("database_service_delete_requires_retention", errors.New("database services require the retained-volume deletion workflow"))
	}
	if err := cleanupServiceRuntime(ctx, log, store, dockerClient, serviceID); err != nil {
		return DeleteRuntimeResult{}, err
	}
	if err := store.DeleteService(ctx, serviceID); err != nil {
		return DeleteRuntimeResult{}, err
	}
	deleteStorageAfterApp(ctx, log, store, dockerClient)
	notifyCaddyAfterDelete(cfg, routeNotifier)
	return DeleteRuntimeResult{}, nil
}

func DeleteApplicationAndRuntime(ctx context.Context, log *slog.Logger, cfg *config.Config, store *repository.Store, dockerClient *mobyclient.Client, applicationID string, routeNotifier RouteNotifier) (DeleteRuntimeResult, error) {
	environments, err := store.ListApplicationEnvironments(ctx, applicationID)
	if err != nil {
		return DeleteRuntimeResult{}, err
	}
	services, err := store.ListApplicationServices(ctx, applicationID)
	if err != nil {
		return DeleteRuntimeResult{}, err
	}
	for _, service := range services {
		if service.ServiceType != "application" {
			return DeleteRuntimeResult{}, ErrCode("application_has_database_services", errors.New("delete database services through their retained-volume workflow first"))
		}
	}
	for _, service := range services {
		if err := cleanupServiceRuntime(ctx, log, store, dockerClient, service.ID); err != nil {
			return DeleteRuntimeResult{}, err
		}
	}
	if err := store.DeleteApplication(ctx, applicationID); err != nil {
		return DeleteRuntimeResult{}, err
	}
	deleteStorageAfterApp(ctx, log, store, dockerClient)
	// Network cleanup is best-effort: an orphaned empty network is a minor leak,
	// not a reason to fail a delete that already committed. dockerClient is nil
	// only in tests; production always constructs one at startup.
	if dockerClient != nil {
		for _, environment := range environments {
			if _, cleanupErr := docker.RemoveEnvironmentNetworkIfEmpty(ctx, dockerClient, environment.ID); cleanupErr != nil && log != nil {
				log.Warn("application environment network cleanup failed", "environment_id", environment.ID, "error", cleanupErr)
			}
		}
	}
	notifyCaddyAfterDelete(cfg, routeNotifier)
	return DeleteRuntimeResult{}, nil
}
