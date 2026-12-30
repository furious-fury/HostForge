package repository

import (
	"context"
	"fmt"
	"time"
)

// RequestMinute says how busy HostForge was in one minute.
type RequestMinute struct {
	At       time.Time `json:"at"`
	Requests int64     `json:"requests"`
	// P95MS is nil when the minute had no requests.
	P95MS *int64 `json:"p95_ms"`
}

// SaveRequestMinutes adds up the last two full minutes before now, and removes
// the ones that are too old. The second one covers a timer that came late.
func (s *Store) SaveRequestMinutes(ctx context.Context, now time.Time) error {
	end := now.UTC().Truncate(time.Minute)
	for _, at := range []time.Time{end.Add(-2 * time.Minute), end.Add(-time.Minute)} {
		times, err := s.queryInt64Slice(ctx, `SELECT duration_ms FROM http_requests WHERE datetime(started_at)>=datetime(?) AND datetime(started_at)<datetime(?)`,
			at.Format(time.RFC3339), at.Add(time.Minute).Format(time.RFC3339))
		if err != nil {
			return fmt.Errorf("read request minute: %w", err)
		}
		var p95 *int64
		if len(times) > 0 {
			_, value := percentileP50P95(times)
			p95 = &value
		}
		// A busy server can drop requests of the older minute before the second
		// look, so a saved minute never shrinks.
		if _, err := s.db.ExecContext(ctx, `
			INSERT INTO request_minutes(at,requests,p95_ms) VALUES(?,?,?)
			ON CONFLICT(at) DO UPDATE SET requests=excluded.requests,p95_ms=excluded.p95_ms WHERE excluded.requests>request_minutes.requests`,
			at.Unix(), len(times), p95); err != nil {
			return fmt.Errorf("save request minute: %w", err)
		}
	}
	if _, err := s.db.ExecContext(ctx, `DELETE FROM request_minutes WHERE at<?`, end.Add(-HostMetricRetention).Unix()); err != nil {
		return fmt.Errorf("remove old request minutes: %w", err)
	}
	return nil
}

// ListRequestHistory returns the minutes since a time, oldest first. Like
// ListHostHistory, a long time keeps the busiest minute of each part.
func (s *Store) ListRequestHistory(ctx context.Context, since time.Time, length time.Duration) ([]RequestMinute, error) {
	width := historyPartSeconds(length)
	rows, err := s.db.QueryContext(ctx, `
		SELECT MAX(at),MAX(requests),MAX(p95_ms) FROM request_minutes WHERE at>=? GROUP BY at/? ORDER BY at/?`, since.Unix(), width, width)
	if err != nil {
		return nil, fmt.Errorf("list request history: %w", err)
	}
	defer rows.Close()
	out := []RequestMinute{}
	for rows.Next() {
		var item RequestMinute
		var at int64
		if err := rows.Scan(&at, &item.Requests, &item.P95MS); err != nil {
			return nil, err
		}
		item.At = time.Unix(at, 0).UTC()
		out = append(out, item)
	}
	return out, rows.Err()
}
