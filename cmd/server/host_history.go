package main

import (
	"context"
	"log/slog"
	"time"

	"github.com/furious-fury/HostForge/internal/hostmetrics"
	"github.com/furious-fury/HostForge/internal/repository"
)

// startMinuteHistory saves the use of the server and the requests to HostForge
// once per minute.
func startMinuteHistory(ctx context.Context, log *slog.Logger, store *repository.Store, sampler *hostmetrics.Sampler) {
	go func() {
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				if item, ok := averageHostMinute(sampler.History(0), now); ok {
					if err := store.SaveHostMetricMinute(ctx, item); err != nil && ctx.Err() == nil {
						log.Warn("save host history failed", "error", err)
					}
				}
				if err := store.SaveRequestMinutes(ctx, now); err != nil && ctx.Err() == nil {
					log.Warn("save request history failed", "error", err)
				}
			}
		}
	}()
}

// averageHostMinute reads the samples of the minute before now. It reports
// false when none of them has numbers.
func averageHostMinute(samples []hostmetrics.Sample, now time.Time) (repository.HostMetricMinute, bool) {
	item := repository.HostMetricMinute{At: now}
	count := 0.0
	for _, sample := range samples {
		// CPU and network need two samples, so the first one has none.
		if sample.Err != "" || !sample.RatesReady || !sample.At.After(now.Add(-time.Minute)) || sample.At.After(now) {
			continue
		}
		count++
		item.CPUPct += sample.CPUPct
		item.MemoryPct += sample.Mem.UsedPct
		for _, disk := range sample.Disks {
			if disk.Mount == "/" {
				item.DiskPct += disk.UsedPct
				break
			}
		}
		for _, network := range sample.Net {
			item.RxBps += network.RxBps
			item.TxBps += network.TxBps
		}
	}
	if count == 0 {
		return item, false
	}
	for _, value := range []*float64{&item.CPUPct, &item.MemoryPct, &item.DiskPct, &item.RxBps, &item.TxBps} {
		*value /= count
	}
	return item, true
}
