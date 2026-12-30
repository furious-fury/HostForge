package services

import (
	"context"

	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/repository"
)

// What HostForge keeps when nobody chose. The build cache is as large as the
// installer lets it grow.
const (
	defaultBuildLogDays    = 90
	defaultBuildCacheBytes = 20 << 30
	defaultAppLogBytes     = 100 << 20
)

// ServerSettings returns the values in use now. The config file gives the
// defaults, and a value that was saved in Settings wins. Read it when the value
// is needed and do not keep it, so that a change works without a restart.
func ServerSettings(ctx context.Context, store *repository.Store, cfg *config.Config) (repository.ServerSettings, error) {
	return store.GetServerSettings(ctx, repository.ServerSettings{
		AppMemoryBytes:    cfg.AppContainerMemoryLimitBytes,
		AppCPUMillis:      cfg.AppContainerCPULimitMillis,
		DeployConcurrency: cfg.DeployConcurrency,
		SessionTTLMinutes: cfg.SessionTTLMinutes,
		CleanupHours:      (cfg.ImageGCIntervalSeconds + 3599) / 3600,
		ImagesKept:        cfg.ImageRetentionPerBinding,
		BuildLogDays:      defaultBuildLogDays,
		BuildCacheBytes:   defaultBuildCacheBytes,
		AppLogBytes:       defaultAppLogBytes,
	})
}
