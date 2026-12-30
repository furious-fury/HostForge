package repository

import (
	"context"
	"fmt"
	"time"
)

// HostMetricRetention is how far back the history of the server goes.
const HostMetricRetention = 30 * 24 * time.Hour

// historyPoints is more than a chart has columns, so no column is empty by chance.
const historyPoints = 240

// HostMetricMinute is the average use of the server in one minute.
type HostMetricMinute struct {
	At        time.Time `json:"at"`
	CPUPct    float64   `json:"cpu_pct"`
	MemoryPct float64   `json:"memory_pct"`
	DiskPct   float64   `json:"disk_pct"`
	RxBps     float64   `json:"rx_bps"`
	TxBps     float64   `json:"tx_bps"`
}

// SaveHostMetricMinute stores one minute and removes the ones that are too old.
func (s *Store) SaveHostMetricMinute(ctx context.Context, item HostMetricMinute) error {
	at := item.At.UTC().Truncate(time.Minute)
	if _, err := s.db.ExecContext(ctx, `
		INSERT INTO host_metric_minutes(at,cpu_pct,memory_pct,disk_pct,rx_bps,tx_bps) VALUES(?,?,?,?,?,?)
		ON CONFLICT(at) DO UPDATE SET cpu_pct=excluded.cpu_pct,memory_pct=excluded.memory_pct,disk_pct=excluded.disk_pct,rx_bps=excluded.rx_bps,tx_bps=excluded.tx_bps`,
		at.Unix(), item.CPUPct, item.MemoryPct, item.DiskPct, item.RxBps, item.TxBps); err != nil {
		return fmt.Errorf("save host metric minute: %w", err)
	}
	if _, err := s.db.ExecContext(ctx, `DELETE FROM host_metric_minutes WHERE at<?`, at.Add(-HostMetricRetention).Unix()); err != nil {
		return fmt.Errorf("remove old host metric minutes: %w", err)
	}
	return nil
}

func historyPartSeconds(length time.Duration) int64 {
	return max(int64(length.Seconds())/historyPoints, 60)
}

// ListHostHistory returns the use of the server since a time, oldest first. A
// long time is cut in equal parts, and each part keeps its busiest minute, so a
// peak stays visible.
func (s *Store) ListHostHistory(ctx context.Context, since time.Time, length time.Duration) ([]HostMetricMinute, error) {
	width := historyPartSeconds(length)
	rows, err := s.db.QueryContext(ctx, `
		SELECT MAX(at),MAX(cpu_pct),MAX(memory_pct),MAX(disk_pct),MAX(rx_bps),MAX(tx_bps)
		FROM host_metric_minutes WHERE at>=? GROUP BY at/? ORDER BY at/?`, since.Unix(), width, width)
	if err != nil {
		return nil, fmt.Errorf("list host history: %w", err)
	}
	defer rows.Close()
	out := []HostMetricMinute{}
	for rows.Next() {
		var item HostMetricMinute
		var at int64
		if err := rows.Scan(&at, &item.CPUPct, &item.MemoryPct, &item.DiskPct, &item.RxBps, &item.TxBps); err != nil {
			return nil, err
		}
		item.At = time.Unix(at, 0).UTC()
		out = append(out, item)
	}
	return out, rows.Err()
}
