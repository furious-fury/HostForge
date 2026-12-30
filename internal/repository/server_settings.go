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
}

// ServerSettingsChange holds the values to change. Nil leaves a value as it is.
type ServerSettingsChange struct {
	AppMemoryBytes    *int64 `json:"app_memory_bytes"`
	AppCPUMillis      *int   `json:"app_cpu_millis"`
	DeployConcurrency *int   `json:"deploy_concurrency"`
	SessionTTLMinutes *int   `json:"session_ttl_minutes"`
}

// GetServerSettings returns the saved values, and defaults for the ones that
// were never changed.
func (s *Store) GetServerSettings(ctx context.Context, defaults ServerSettings) (ServerSettings, error) {
	settings := defaults
	err := s.db.QueryRowContext(ctx, `
		SELECT COALESCE(app_memory_bytes,?),COALESCE(app_cpu_millis,?),COALESCE(deploy_concurrency,?),COALESCE(session_ttl_minutes,?)
		FROM server_settings WHERE id=1`,
		defaults.AppMemoryBytes, defaults.AppCPUMillis, defaults.DeployConcurrency, defaults.SessionTTLMinutes,
	).Scan(&settings.AppMemoryBytes, &settings.AppCPUMillis, &settings.DeployConcurrency, &settings.SessionTTLMinutes)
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
		INSERT INTO server_settings(id,app_memory_bytes,app_cpu_millis,deploy_concurrency,session_ttl_minutes,updated_at) VALUES(1,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET
			app_memory_bytes=COALESCE(excluded.app_memory_bytes,app_memory_bytes),
			app_cpu_millis=COALESCE(excluded.app_cpu_millis,app_cpu_millis),
			deploy_concurrency=COALESCE(excluded.deploy_concurrency,deploy_concurrency),
			session_ttl_minutes=COALESCE(excluded.session_ttl_minutes,session_ttl_minutes),
			updated_at=excluded.updated_at`,
		change.AppMemoryBytes, change.AppCPUMillis, change.DeployConcurrency, change.SessionTTLMinutes,
		time.Now().UTC().Format(time.RFC3339Nano)); err != nil {
		return fmt.Errorf("save server settings: %w", err)
	}
	return nil
}
