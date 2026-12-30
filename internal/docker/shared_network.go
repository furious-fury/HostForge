package docker

import (
	"context"
	"errors"
	"fmt"

	"github.com/containerd/errdefs"
	"github.com/moby/moby/api/types/network"
	"github.com/moby/moby/client"
)

// SharedNetworkName is the network that every app and database joins next to
// the network of its environment. It lets the private URL of a database work
// in every project on the server.
const SharedNetworkName = "hostforge-shared"

const sharedNetworkType = "shared-network"

// EnsureSharedNetwork creates the shared network when it does not exist.
//
// It is internal: containers reach each other on it, but it is never their way
// out. The environment network keeps the default route and the published port,
// so joining a running container does not interrupt its traffic.
func EnsureSharedNetwork(ctx context.Context, cli *client.Client) (string, error) {
	id, err := inspectSharedNetwork(ctx, cli)
	if !errdefs.IsNotFound(err) {
		return id, err
	}
	created, err := cli.NetworkCreate(ctx, SharedNetworkName, client.NetworkCreateOptions{
		Driver:   "bridge",
		Internal: true,
		Labels:   map[string]string{ManagedLabel: "true", ResourceTypeLabel: sharedNetworkType},
	})
	if errdefs.IsConflict(err) {
		// Another job created it at the same moment.
		return inspectSharedNetwork(ctx, cli)
	}
	if err != nil {
		return "", fmt.Errorf("create shared network: %w", err)
	}
	return created.ID, nil
}

func inspectSharedNetwork(ctx context.Context, cli *client.Client) (string, error) {
	inspected, err := cli.NetworkInspect(ctx, SharedNetworkName, client.NetworkInspectOptions{})
	if err != nil {
		return "", fmt.Errorf("inspect shared network: %w", err)
	}
	labels := inspected.Network.Labels
	if labels[ManagedLabel] != "true" || labels[ResourceTypeLabel] != sharedNetworkType {
		return "", fmt.Errorf("network %s exists without matching HostForge ownership labels", SharedNetworkName)
	}
	return inspected.Network.ID, nil
}

func joinSharedNetwork(ctx context.Context, cli *client.Client, containerID string, aliases []string) error {
	networkID, err := EnsureSharedNetwork(ctx, cli)
	if err != nil {
		return err
	}
	if _, err := cli.NetworkConnect(ctx, networkID, client.NetworkConnectOptions{
		Container: containerID, EndpointConfig: &network.EndpointSettings{Aliases: aliases},
	}); err != nil {
		return fmt.Errorf("connect container %s to the shared network: %w", shortID(containerID), err)
	}
	return nil
}

// JoinSharedNetwork adds every app and database container that is not on the
// shared network yet, and returns how many it added. Containers from before
// the shared network existed join while they run, without a restart.
func JoinSharedNetwork(ctx context.Context, cli *client.Client) (int, error) {
	if _, err := EnsureSharedNetwork(ctx, cli); err != nil {
		return 0, err
	}
	listed, err := cli.ContainerList(ctx, client.ContainerListOptions{All: true, Filters: make(client.Filters).Add("label", ManagedLabel+"=true")})
	if err != nil {
		return 0, fmt.Errorf("list managed containers: %w", err)
	}
	joined := 0
	var failures []error
	for _, item := range listed.Items {
		kind := item.Labels[ResourceTypeLabel]
		if kind != "application-container" && kind != "database-container" {
			continue
		}
		container, err := InspectManagedContainer(ctx, cli, item.ID)
		if errdefs.IsNotFound(err) {
			continue
		}
		if err != nil {
			failures = append(failures, err)
			continue
		}
		if _, ok := container.NetworkAliases[SharedNetworkName]; ok {
			continue
		}
		// The names it already has, so a database keeps the host in its URL.
		aliases := container.NetworkAliases[EnvironmentNetworkName(item.Labels[EnvironmentIDLabel])]
		if err := joinSharedNetwork(ctx, cli, item.ID, aliases); err != nil {
			if !errdefs.IsNotFound(err) {
				failures = append(failures, err)
			}
			continue
		}
		joined++
	}
	return joined, errors.Join(failures...)
}
