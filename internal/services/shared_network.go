package services

import (
	"context"
	"log/slog"
	"time"

	"github.com/furious-fury/HostForge/internal/docker"
	mobyclient "github.com/moby/moby/client"
)

// StartSharedNetworkLoop keeps every app and database on the shared network.
// New containers join when they start. The loop adds the ones from before an
// update, and the ones that somebody took off the network by hand.
func StartSharedNetworkLoop(ctx context.Context, log *slog.Logger, dockerClient *mobyclient.Client) {
	go func() {
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			joined, err := docker.JoinSharedNetwork(ctx, dockerClient)
			if joined > 0 {
				log.Info("containers joined the shared network", "count", joined)
			}
			if err != nil && ctx.Err() == nil {
				log.Warn("joining the shared network failed", "error", err)
			}
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	}()
}
