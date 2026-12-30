package repository

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"
)

type DeployStatsFilter struct {
	Since         time.Time
	ApplicationID string
	ServiceID     string
}

// DeployStats says how deploys went in a time. Times are of work that
// succeeded: a deploy that fails early would make them look short.
type DeployStats struct {
	Ended     int               `json:"ended"`
	Failed    int               `json:"failed"`
	TypicalMS int64             `json:"typical_ms"`
	LongestMS int64             `json:"longest_ms"`
	Steps     []DeployStepStats `json:"steps"`
	// Times has the successful deploys, oldest first.
	Times []DeployTime `json:"times"`
}

type DeployStepStats struct {
	Step      string `json:"step"`
	Failed    int    `json:"failed"`
	TypicalMS int64  `json:"typical_ms"`
	LongestMS int64  `json:"longest_ms"`
}

type DeployTime struct {
	At         string `json:"at"`
	DurationMS int64  `json:"duration_ms"`
}

func (s *Store) SummarizeDeploys(ctx context.Context, filter DeployStatsFilter) (DeployStats, error) {
	out := DeployStats{Steps: []DeployStepStats{}, Times: []DeployTime{}}
	where := " WHERE datetime(d.created_at)>=datetime(?)"
	args := []any{filter.Since.UTC().Format(time.RFC3339)}
	if value := strings.TrimSpace(filter.ApplicationID); value != "" {
		where += " AND svc.application_id=?"
		args = append(args, value)
	}
	if value := strings.TrimSpace(filter.ServiceID); value != "" {
		where += " AND d.service_id=?"
		args = append(args, value)
	}
	if err := s.db.QueryRowContext(ctx, `
		SELECT COUNT(CASE WHEN d.status IN ('SUCCESS','FAILED') THEN 1 END),COUNT(CASE WHEN d.status='FAILED' THEN 1 END)
		FROM deployments d LEFT JOIN services svc ON svc.id=d.service_id`+where, args...).Scan(&out.Ended, &out.Failed); err != nil {
		return out, fmt.Errorf("count deploys: %w", err)
	}

	rows, err := s.db.QueryContext(ctx, `
		SELECT ds.step,ds.status,COALESCE(ds.duration_ms,0),ds.ended_at
		FROM deploy_steps ds JOIN deployments d ON d.id=ds.deployment_id LEFT JOIN services svc ON svc.id=d.service_id`+where+`
		ORDER BY ds.id`, args...)
	if err != nil {
		return out, fmt.Errorf("list deploy step times: %w", err)
	}
	defer rows.Close()
	times := map[string][]int64{}
	failed := map[string]int{}
	order := []string{}
	for rows.Next() {
		var step, status, ended string
		var duration int64
		if err := rows.Scan(&step, &status, &duration, &ended); err != nil {
			return out, err
		}
		if !slices.Contains(order, step) {
			order = append(order, step)
		}
		switch status {
		case "ok":
			times[step] = append(times[step], duration)
			if step == "deploy_total" {
				out.Times = append(out.Times, DeployTime{At: ended, DurationMS: duration})
			}
		case "failed":
			failed[step]++
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	for _, step := range order {
		typical, _ := percentileP50P95(times[step])
		longest := int64(0)
		if len(times[step]) > 0 {
			longest = slices.Max(times[step])
		}
		if step == "deploy_total" {
			out.TypicalMS, out.LongestMS = typical, longest
			continue
		}
		out.Steps = append(out.Steps, DeployStepStats{Step: step, Failed: failed[step], TypicalMS: typical, LongestMS: longest})
	}
	return out, nil
}
