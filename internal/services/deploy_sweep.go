package services

import (
	"context"
	"log/slog"

	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
	mobyclient "github.com/moby/moby/client"
)

// SweepOrphanedDeployContainers removes application containers a killed deploy
// left running. It runs once at startup, after operation recovery has settled
// the deployment states and before the deploy runtime starts claiming work --
// see the call site in cmd/server for why that ordering is load-bearing.
//
// It mirrors reconcileDatabaseInstances: iterate the rows the store selects,
// inspect each container, and act only on what is positively identified as
// owned. The store already filters to RUNNING rows whose deployment is
// terminal and not active; this adds the label check that reconcile uses,
// because a leaked container costs a port and some memory while a wrongly
// removed one is an outage. Anything that cannot be confirmed is left alone
// and logged.
//
// It is best-effort: a failure on one container is logged and the sweep moves
// on, and a failure to list is returned but never fatal to startup.
func SweepOrphanedDeployContainers(ctx context.Context, log *slog.Logger, store *repository.Store, dockerClient *mobyclient.Client) (removed int, err error) {
	// A command of a deploy that ended in the middle must not go on, while the
	// old version starts again on the same files.
	if err := docker.RemoveDeployCommands(ctx, dockerClient); err != nil {
		log.Warn("could not remove the command of a broken deploy", "error", err)
	}
	candidates, err := store.ListSweepableDeployContainers(ctx)
	if err != nil {
		return 0, err
	}
	for _, candidate := range candidates {
		if removeOwnedDeployContainer(ctx, log, store, dockerClient, candidate) {
			removed++
		}
	}
	removeUnusedAppNetworks(ctx, log, store, dockerClient)
	return removed, nil
}

// removeOwnedDeployContainer stops and removes one container and marks its row
// REMOVED, but only after its live labels confirm that it belongs to that row.
// It reports whether it removed the container, and logs why when it did not.
func removeOwnedDeployContainer(ctx context.Context, log *slog.Logger, store *repository.Store, dockerClient *mobyclient.Client, candidate repository.SweepableContainer) bool {
	log = log.With(
		"docker_container_id", ShortID(candidate.DockerContainerID),
		"container_row_id", candidate.ContainerRowID,
		"deployment_id", candidate.DeploymentID,
		"service_id", candidate.ServiceID,
		"environment_id", candidate.EnvironmentID)
	inspection, err := docker.InspectManagedContainer(ctx, dockerClient, candidate.DockerContainerID)
	if err != nil {
		// Already gone: the container gets no reprieve, but the row is stale
		// and should stop being selected and counted in port accounting.
		if docker.IsNotFound(err) {
			if err := store.UpdateContainerStatus(ctx, candidate.ContainerRowID, "REMOVED"); err != nil {
				log.Warn("failed to mark missing deploy container removed", "error", err)
			}
			return false
		}
		log.Warn("deploy container inspection failed; leaving it alone", "error", err)
		return false
	}
	if inspection.Labels[docker.ResourceTypeLabel] != "application-container" ||
		inspection.Labels[docker.ServiceIDLabel] != candidate.ServiceID ||
		inspection.Labels[docker.EnvironmentIDLabel] != candidate.EnvironmentID {
		log.Warn("deploy container ownership labels do not match its row; leaving it alone")
		return false
	}
	if err := removeDeployContainer(ctx, dockerClient, candidate.DockerContainerID, candidate.Part); err != nil {
		log.Warn("failed to remove deploy container", "error", err)
		return false
	}
	if err := store.UpdateContainerStatus(ctx, candidate.ContainerRowID, "REMOVED"); err != nil {
		log.Warn("removed deploy container but failed to mark its row", "error", err)
	}
	log.Info("removed deploy container")
	return true
}
