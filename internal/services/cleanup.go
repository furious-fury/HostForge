package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
	mobyclient "github.com/moby/moby/client"
)

const (
	cleanupCheckInterval = time.Minute
	cleanupTimeout       = 15 * time.Minute
	// A folder that no deployment uses goes only after this, so that a build of
	// this moment never loses its files.
	leftoverAge = 24 * time.Hour
)

// The parts of a cleanup, for CleanupResult.Failed.
const (
	cleanupContainers = "containers"
	cleanupImages     = "images"
	cleanupBuildLogs  = "build_logs"
	cleanupFolders    = "folders"
	cleanupBuildCache = "build_cache"
)

var deploymentID = regexp.MustCompile(`^[0-9a-f]{32}$`)

// Cleaner removes what HostForge made and no longer needs. It never touches
// databases, their backups or a running app.
type Cleaner struct {
	log          *slog.Logger
	cfg          *config.Config
	store        *repository.Store
	dockerClient *mobyclient.Client
	// pruneCache deletes the oldest build cache above the given size, and
	// returns how much it freed.
	pruneCache func(ctx context.Context, keepBytes int64) (int64, error)
	running    atomic.Bool
}

func NewCleaner(log *slog.Logger, cfg *config.Config, store *repository.Store, dockerClient *mobyclient.Client) *Cleaner {
	return &Cleaner{
		log: log.With("component", "cleanup"), cfg: cfg, store: store, dockerClient: dockerClient,
		pruneCache: func(ctx context.Context, keepBytes int64) (int64, error) { return pruneBuildCache(ctx, cfg, keepBytes) },
	}
}

// Start cleans up as often as the settings say, until ctx ends. The settings
// count from the next check on, without a restart.
func (c *Cleaner) Start(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(cleanupCheckInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				due, err := c.due(ctx, now)
				if err != nil {
					c.log.Warn("read cleanup settings failed", "error", err)
				}
				if due && c.running.CompareAndSwap(false, true) {
					c.run(ctx)
				}
			}
		}
	}()
}

func (c *Cleaner) due(ctx context.Context, now time.Time) (bool, error) {
	settings, err := ServerSettings(ctx, c.store, c.cfg)
	if err != nil || settings.CleanupHours == 0 {
		return false, err
	}
	last, err := c.store.LastCleanup(ctx)
	return err == nil && now.Sub(last.FinishedAt) >= time.Duration(settings.CleanupHours)*time.Hour, err
}

// Running reports whether a cleanup runs now.
func (c *Cleaner) Running() bool { return c.running.Load() }

// RunNow starts a cleanup in the background. It returns false when one runs
// already.
func (c *Cleaner) RunNow(ctx context.Context) bool {
	if !c.running.CompareAndSwap(false, true) {
		return false
	}
	go c.run(ctx)
	return true
}

func (c *Cleaner) run(ctx context.Context) {
	defer c.running.Store(false)
	ctx, cancel := context.WithTimeout(ctx, cleanupTimeout)
	defer cancel()
	settings, err := ServerSettings(ctx, c.store, c.cfg)
	if err != nil {
		c.log.Error("read cleanup settings failed", "error", err)
		return
	}
	result := c.clean(ctx, settings, time.Now())
	if errors.Is(ctx.Err(), context.Canceled) {
		// HostForge stops. The next start does the rest.
		return
	}
	if err := c.store.SaveCleanup(context.WithoutCancel(ctx), result); err != nil {
		c.log.Error("save cleanup failed", "error", err)
	}
	c.log.Info("cleaned up", "freed_bytes", result.FreedBytes, "images", result.Images, "containers", result.Containers,
		"build_logs", result.BuildLogs, "folders", result.Folders, "failed", result.Failed)
}

// clean does every part, also when one before it fails.
func (c *Cleaner) clean(ctx context.Context, settings repository.ServerSettings, now time.Time) repository.CleanupResult {
	var result repository.CleanupResult
	part := func(name string, clean func() error) {
		if err := clean(); err != nil {
			c.log.Warn("cleanup failed", "part", name, "error", err)
			result.Failed = append(result.Failed, name)
		}
	}
	// Containers first, because an image that a container uses cannot go.
	part(cleanupContainers, func() (err error) {
		result.Containers, err = SweepOrphanedDeployContainers(ctx, c.log, c.store, c.dockerClient)
		return err
	})
	part(cleanupImages, func() error {
		before, err := docker.ImagesSize(ctx, c.dockerClient)
		if err != nil {
			return err
		}
		if result.Images, err = SweepUnreferencedImages(ctx, c.log, c.store, c.dockerClient, settings.ImagesKept); err != nil || result.Images == 0 {
			return err
		}
		after, err := docker.ImagesSize(ctx, c.dockerClient)
		// A build that ends now makes the images grow.
		if err == nil {
			result.FreedBytes += max(0, before-after)
		}
		return err
	})
	part(cleanupBuildLogs, func() error {
		if settings.BuildLogDays == 0 {
			return nil
		}
		removed, freed, err := c.removeBuildLogs(ctx, now.AddDate(0, 0, -settings.BuildLogDays))
		result.BuildLogs, result.FreedBytes = removed, result.FreedBytes+freed
		return err
	})
	part(cleanupFolders, func() error {
		volumes, volumeErr := RemoveDeletedAppVolumes(ctx, c.log, c.store, c.dockerClient)
		removed, freed, err := c.removeLeftoverFolders(ctx, now.Add(-leftoverAge))
		result.Folders, result.FreedBytes = volumes+removed, result.FreedBytes+freed
		return errors.Join(volumeErr, err)
	})
	part(cleanupBuildCache, func() error {
		freed, err := c.pruneCache(ctx, settings.BuildCacheBytes)
		result.FreedBytes += freed
		return err
	})
	result.FinishedAt = time.Now()
	return result
}

// removeBuildLogs deletes the build logs that nobody wrote to since the cutoff.
// The logs folder can be one that other programs use too, so only a file with
// the name of a deployment counts.
func (c *Cleaner) removeBuildLogs(ctx context.Context, cutoff time.Time) (removed int, freed int64, err error) {
	entries, err := oldEntries(c.cfg.LogsDir(), cutoff)
	if err != nil {
		return 0, 0, err
	}
	inUse, _, err := c.store.DeploymentFilesInUse(ctx)
	if err != nil {
		return 0, 0, err
	}
	for _, entry := range entries {
		id, isLog := strings.CutSuffix(entry.Name(), ".log")
		if !isLog || !entry.Mode().IsRegular() || !deploymentID.MatchString(id) || inUse[id] {
			continue
		}
		if removeErr := os.Remove(filepath.Join(c.cfg.LogsDir(), entry.Name())); removeErr != nil {
			err = errors.Join(err, removeErr)
			continue
		}
		removed++
		freed += entry.Size()
	}
	return removed, freed, err
}

// removeLeftoverFolders deletes the code of deleted apps, and the temporary
// files of builds that were cut off. Those can hold secrets.
func (c *Cleaner) removeLeftoverFolders(ctx context.Context, cutoff time.Time) (removed int, freed int64, err error) {
	remove := func(root string, unused func(name string) bool, entries []fs.FileInfo) {
		for _, entry := range entries {
			if !entry.IsDir() || !unused(entry.Name()) {
				continue
			}
			path := filepath.Join(root, entry.Name())
			size := folderSize(path)
			if removeErr := os.RemoveAll(path); removeErr != nil {
				err = errors.Join(err, removeErr)
				continue
			}
			removed++
			freed += size
		}
	}

	// List the folders before the deployments: a deployment is saved before its
	// folder exists, so no new folder can look unused.
	worktrees, listErr := oldEntries(c.cfg.WorktreesDir(), cutoff)
	if listErr != nil {
		return 0, 0, listErr
	}
	_, inUse, listErr := c.store.DeploymentFilesInUse(ctx)
	if listErr != nil {
		return 0, 0, listErr
	}
	names := make(map[string]bool, len(inUse))
	for path := range inUse {
		names[filepath.Base(path)] = true
	}
	remove(c.cfg.WorktreesDir(), func(name string) bool { return !names[name] }, worktrees)

	if root := strings.TrimSpace(c.cfg.RailpackArtifactsDir); root != "" {
		plans, listErr := oldEntries(root, cutoff)
		if listErr != nil {
			return removed, freed, errors.Join(err, listErr)
		}
		remove(root, func(name string) bool { return strings.HasPrefix(name, "deployment-") }, plans)
	}
	return removed, freed, err
}

// oldEntries lists what is in a folder and did not change since the cutoff. A
// folder that does not exist yet is empty.
func oldEntries(root string, cutoff time.Time) ([]fs.FileInfo, error) {
	entries, err := os.ReadDir(root)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var old []fs.FileInfo
	for _, entry := range entries {
		if info, err := entry.Info(); err == nil && info.ModTime().Before(cutoff) {
			old = append(old, info)
		}
	}
	return old, nil
}

func folderSize(root string) (size int64) {
	_ = filepath.WalkDir(root, func(_ string, entry fs.DirEntry, err error) error {
		if err == nil && entry.Type().IsRegular() {
			if info, err := entry.Info(); err == nil {
				size += info.Size()
			}
		}
		return nil
	})
	return size
}

// pruneBuildCache asks BuildKit to delete the cache that was not used for the
// longest time. BuildKit keeps what a build uses now.
func pruneBuildCache(ctx context.Context, cfg *config.Config, keepBytes int64) (int64, error) {
	command := exec.CommandContext(ctx, cfg.BuildKitBin, "--addr", cfg.BuildKitAddress, "prune",
		"--keep-storage", strconv.FormatInt(keepBytes/1_000_000, 10), "--format", "{{json .}}")
	var problem strings.Builder
	command.Stderr = &problem
	output, err := command.Output()
	if err != nil {
		return 0, fmt.Errorf("prune build cache: %w: %s", err, strings.TrimSpace(problem.String()))
	}
	return prunedBytes(output)
}

// prunedBytes adds up the records that buildctl prints, one object for each.
func prunedBytes(output []byte) (total int64, err error) {
	decoder := json.NewDecoder(strings.NewReader(string(output)))
	for decoder.More() {
		var record struct {
			Size int64 `json:"size"`
		}
		if err := decoder.Decode(&record); err != nil {
			return total, fmt.Errorf("read pruned build cache: %w", err)
		}
		total += record.Size
	}
	return total, nil
}
