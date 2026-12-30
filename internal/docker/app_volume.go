package docker

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/containerd/errdefs"
	"github.com/moby/moby/api/types/mount"
	"github.com/moby/moby/client"
)

const appVolumeType = "app-volume"

// VolumeMount puts a volume at a path in a container. Without a Name, Docker
// makes one for this container only.
type VolumeMount struct {
	Name     string
	Path     string
	ReadOnly bool
}

func volumeMounts(volumes []VolumeMount) []mount.Mount {
	var mounts []mount.Mount
	for _, volume := range volumes {
		mounts = append(mounts, mount.Mount{Type: mount.TypeVolume, Source: volume.Name, Target: volume.Path, ReadOnly: volume.ReadOnly})
	}
	return mounts
}

// EnsureAppVolume makes the volume for the files of an app, or accepts the one
// that is there already. It refuses a volume that HostForge did not make.
func EnsureAppVolume(ctx context.Context, cli *client.Client, name string, labels map[string]string) error {
	inspected, err := cli.VolumeInspect(ctx, name, client.VolumeInspectOptions{})
	if err == nil {
		if !isAppVolume(inspected.Volume.Labels) {
			return fmt.Errorf("volume %s exists without HostForge ownership labels", name)
		}
		return nil
	}
	if !errdefs.IsNotFound(err) {
		return fmt.Errorf("inspect volume %s: %w", name, err)
	}
	owned := map[string]string{ManagedLabel: "true", ResourceTypeLabel: appVolumeType}
	for key, value := range labels {
		owned[key] = value
	}
	if _, err := cli.VolumeCreate(ctx, client.VolumeCreateOptions{Name: name, Labels: owned}); err != nil {
		return fmt.Errorf("create volume %s: %w", name, err)
	}
	return nil
}

func isAppVolume(labels map[string]string) bool {
	return labels[ManagedLabel] == "true" && labels[ResourceTypeLabel] == appVolumeType
}

// RemoveAppVolume deletes the files of an app for good. It returns false when a
// container still has the volume. A volume that is gone counts as deleted.
func RemoveAppVolume(ctx context.Context, cli *client.Client, name string) (bool, error) {
	inspected, err := cli.VolumeInspect(ctx, name, client.VolumeInspectOptions{})
	if errdefs.IsNotFound(err) {
		return true, nil
	}
	if err != nil {
		return false, fmt.Errorf("inspect volume %s: %w", name, err)
	}
	if !isAppVolume(inspected.Volume.Labels) {
		return false, fmt.Errorf("refusing to remove volume %s without HostForge ownership labels", name)
	}
	_, err = cli.VolumeRemove(ctx, name, client.VolumeRemoveOptions{})
	if errdefs.IsConflict(err) {
		return false, nil
	}
	if err != nil && !errdefs.IsNotFound(err) {
		return false, fmt.Errorf("remove volume %s: %w", name, err)
	}
	return true, nil
}

// UsesVolume reports whether a container has one of the volumes.
func UsesVolume(ctx context.Context, cli *client.Client, containerID string, volumes []VolumeMount) (bool, error) {
	inspected, err := cli.ContainerInspect(ctx, strings.TrimSpace(containerID), client.ContainerInspectOptions{})
	if errdefs.IsNotFound(err) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("inspect volumes of container %s: %w", shortID(containerID), err)
	}
	for _, mounted := range inspected.Container.Mounts {
		if slices.ContainsFunc(volumes, func(volume VolumeMount) bool { return volume.Name == mounted.Name }) {
			return true, nil
		}
	}
	return false, nil
}
