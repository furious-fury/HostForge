package services

import (
	"context"

	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/repository"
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
	})
}
