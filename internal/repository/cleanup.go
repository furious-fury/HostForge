package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

// CleanupResult is what one cleanup did.
type CleanupResult struct {
	FinishedAt time.Time `json:"finished_at"`
	FreedBytes int64     `json:"freed_bytes"`
	Images     int       `json:"images"`
	Containers int       `json:"containers"`
	BuildLogs  int       `json:"build_logs"`
	Folders    int       `json:"folders"`
	// Failed names the parts that did not work.
	Failed []string `json:"failed"`
}

// LastCleanup returns the last cleanup, or a zero FinishedAt before the first.
func (s *Store) LastCleanup(ctx context.Context) (CleanupResult, error) {
	var result CleanupResult
	var finished, failed string
	err := s.db.QueryRowContext(ctx, `SELECT finished_at,freed_bytes,images,containers,build_logs,folders,failed FROM cleanup_result WHERE id=1`).
		Scan(&finished, &result.FreedBytes, &result.Images, &result.Containers, &result.BuildLogs, &result.Folders, &failed)
	if errors.Is(err, sql.ErrNoRows) {
		return CleanupResult{}, nil
	}
	if err != nil {
		return CleanupResult{}, fmt.Errorf("read last cleanup: %w", err)
	}
	if result.FinishedAt, err = time.Parse(time.RFC3339Nano, finished); err != nil {
		return CleanupResult{}, fmt.Errorf("read time of last cleanup: %w", err)
	}
	if failed != "" {
		result.Failed = strings.Split(failed, ",")
	}
	return result, nil
}

func (s *Store) SaveCleanup(ctx context.Context, result CleanupResult) error {
	if _, err := s.db.ExecContext(ctx, `
		INSERT OR REPLACE INTO cleanup_result(id,finished_at,freed_bytes,images,containers,build_logs,folders,failed) VALUES(1,?,?,?,?,?,?,?)`,
		result.FinishedAt.UTC().Format(time.RFC3339Nano), result.FreedBytes, result.Images, result.Containers, result.BuildLogs, result.Folders, strings.Join(result.Failed, ",")); err != nil {
		return fmt.Errorf("save cleanup: %w", err)
	}
	return nil
}

// DeploymentFilesInUse returns the deployments whose build log must stay, which
// run now or wait for their turn, and every code folder that a deployment uses.
func (s *Store) DeploymentFilesInUse(ctx context.Context) (logs, worktrees map[string]bool, err error) {
	if logs, err = s.stringSet(ctx, `
		SELECT active_deployment_id FROM service_environments WHERE active_deployment_id<>''
		UNION SELECT id FROM deployments WHERE status IN ('QUEUED','BUILDING')`); err != nil {
		return nil, nil, err
	}
	worktrees, err = s.stringSet(ctx, `SELECT DISTINCT worktree FROM deployments WHERE worktree<>''`)
	return logs, worktrees, err
}

func (s *Store) stringSet(ctx context.Context, query string) (map[string]bool, error) {
	rows, err := s.db.QueryContext(ctx, query)
	if err != nil {
		return nil, fmt.Errorf("list files in use: %w", err)
	}
	defer rows.Close()
	set := map[string]bool{}
	for rows.Next() {
		var value string
		if err := rows.Scan(&value); err != nil {
			return nil, fmt.Errorf("scan file in use: %w", err)
		}
		set[value] = true
	}
	return set, rows.Err()
}
