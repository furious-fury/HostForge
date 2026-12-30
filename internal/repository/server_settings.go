package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// ServerSettings are the server values that an operator can change while
// HostForge runs. A limit of 0 means no limit.
type ServerSettings struct {
	AppMemoryBytes    int64 `json:"app_memory_bytes"`
	AppCPUMillis      int   `json:"app_cpu_millis"`
	DeployConcurrency int   `json:"deploy_concurrency"`
	SessionTTLMinutes int   `json:"session_ttl_minutes"`
	// CleanupHours is the time between two cleanups, and 0 is never.
	CleanupHours int `json:"cleanup_hours"`
	// ImagesKept is for each app and environment, and counts the one in use.
	ImagesKept int `json:"images_kept"`
	// BuildLogDays is how long a build log stays, and 0 is always.
	BuildLogDays    int   `json:"build_log_days"`
	BuildCacheBytes int64 `json:"build_cache_bytes"`
	AppLogBytes     int64 `json:"app_log_bytes"`
}

// ServerSettingsChange holds the values to change. Nil leaves a value as it is.
type ServerSettingsChange struct {
	AppMemoryBytes    *int64 `json:"app_memory_bytes"`
	AppCPUMillis      *int   `json:"app_cpu_millis"`
	DeployConcurrency *int   `json:"deploy_concurrency"`
	SessionTTLMinutes *int   `json:"session_ttl_minutes"`
	CleanupHours      *int   `json:"cleanup_hours"`
	ImagesKept        *int   `json:"images_kept"`
	BuildLogDays      *int   `json:"build_log_days"`
	BuildCacheBytes   *int64 `json:"build_cache_bytes"`
	AppLogBytes       *int64 `json:"app_log_bytes"`
}

// GetServerSettings returns the saved values, and defaults for the ones that
// were never changed.
func (s *Store) GetServerSettings(ctx context.Context, defaults ServerSettings) (ServerSettings, error) {
	settings := defaults
	err := s.db.QueryRowContext(ctx, `
		SELECT COALESCE(app_memory_bytes,?),COALESCE(app_cpu_millis,?),COALESCE(deploy_concurrency,?),COALESCE(session_ttl_minutes,?),
			COALESCE(cleanup_hours,?),COALESCE(images_kept,?),COALESCE(build_log_days,?),COALESCE(build_cache_bytes,?),COALESCE(app_log_bytes,?)
		FROM server_settings WHERE id=1`,
		defaults.AppMemoryBytes, defaults.AppCPUMillis, defaults.DeployConcurrency, defaults.SessionTTLMinutes,
		defaults.CleanupHours, defaults.ImagesKept, defaults.BuildLogDays, defaults.BuildCacheBytes, defaults.AppLogBytes,
	).Scan(&settings.AppMemoryBytes, &settings.AppCPUMillis, &settings.DeployConcurrency, &settings.SessionTTLMinutes,
		&settings.CleanupHours, &settings.ImagesKept, &settings.BuildLogDays, &settings.BuildCacheBytes, &settings.AppLogBytes)
	if errors.Is(err, sql.ErrNoRows) {
		return defaults, nil
	}
	if err != nil {
		return ServerSettings{}, fmt.Errorf("read server settings: %w", err)
	}
	return settings, nil
}

func (s *Store) SaveServerSettings(ctx context.Context, change ServerSettingsChange) error {
	if _, err := s.db.ExecContext(ctx, `
		INSERT INTO server_settings(id,app_memory_bytes,app_cpu_millis,deploy_concurrency,session_ttl_minutes,
			cleanup_hours,images_kept,build_log_days,build_cache_bytes,app_log_bytes,updated_at) VALUES(1,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET
			app_memory_bytes=COALESCE(excluded.app_memory_bytes,app_memory_bytes),
			app_cpu_millis=COALESCE(excluded.app_cpu_millis,app_cpu_millis),
			deploy_concurrency=COALESCE(excluded.deploy_concurrency,deploy_concurrency),
			session_ttl_minutes=COALESCE(excluded.session_ttl_minutes,session_ttl_minutes),
			cleanup_hours=COALESCE(excluded.cleanup_hours,cleanup_hours),
			images_kept=COALESCE(excluded.images_kept,images_kept),
			build_log_days=COALESCE(excluded.build_log_days,build_log_days),
			build_cache_bytes=COALESCE(excluded.build_cache_bytes,build_cache_bytes),
			app_log_bytes=COALESCE(excluded.app_log_bytes,app_log_bytes),
			updated_at=excluded.updated_at`,
		change.AppMemoryBytes, change.AppCPUMillis, change.DeployConcurrency, change.SessionTTLMinutes,
		change.CleanupHours, change.ImagesKept, change.BuildLogDays, change.BuildCacheBytes, change.AppLogBytes,
		time.Now().UTC().Format(time.RFC3339Nano)); err != nil {
		return fmt.Errorf("save server settings: %w", err)
	}
	return nil
}
