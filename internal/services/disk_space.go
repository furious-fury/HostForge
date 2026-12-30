package services

import (
	"context"
	"fmt"
	"strings"

	"github.com/furious-fury/HostForge/internal/config"
	mobyclient "github.com/moby/moby/client"
)

// dockerStorageRoot returns the directory where the Docker daemon keeps images
// and volumes, or "" when the daemon does not report one.
func dockerStorageRoot(ctx context.Context, dockerClient *mobyclient.Client) (string, error) {
	info, err := dockerClient.Info(ctx, mobyclient.InfoOptions{})
	if err != nil {
		return "", fmt.Errorf("inspect Docker storage root: %w", err)
	}
	return strings.TrimSpace(info.Info.DockerRootDir), nil
}

// buildDiskPaths lists every place that a deploy writes to.
func buildDiskPaths(cfg *config.Config, dockerRoot, logsDir string) []string {
	paths := []string{cfg.DataDir, logsDir}
	if dockerRoot != "" {
		paths = append(paths, dockerRoot)
	}
	return paths
}

// requireBuildDiskReserve rejects a deploy when any filesystem it writes to is
// below the configured reserve (ADR-0001). BuildKit's state is a Docker
// volume, so Docker's storage root covers it as well as the images. Space that
// cannot be measured also rejects the deploy: skipping the check quietly would
// bring back a limit that does nothing.
func requireBuildDiskReserve(ctx context.Context, dockerClient *mobyclient.Client, cfg *config.Config, logsDir string) error {
	dockerRoot, err := dockerStorageRoot(ctx, dockerClient)
	if err != nil {
		return ErrCode("disk_space_check_failed", err)
	}
	for _, path := range buildDiskPaths(cfg, dockerRoot, logsDir) {
		available, err := availableFilesystemBytes(path)
		if err != nil {
			return ErrCode("disk_space_check_failed", fmt.Errorf("measure free disk space at %s: %w", path, err))
		}
		if available < cfg.RailpackMinFreeDiskBytes {
			const mib = 1024 * 1024
			return ErrCode("low_disk_space", fmt.Errorf("low disk space at %s: %d MiB free, %d MiB required (%s)",
				path, available/mib, cfg.RailpackMinFreeDiskBytes/mib, config.RailpackMinFreeDiskBytesEnv))
		}
	}
	return nil
}
