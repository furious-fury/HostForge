package services

import (
	"context"
	"log/slog"
	"time"

	"github.com/furious-fury/HostForge/internal/repository"
	mobyclient "github.com/moby/moby/client"
)

const (
	// retireInterval is how often superseded containers are looked for.
	retireInterval = 5 * time.Second
	// retireGrace is how long a container keeps running once Caddy has stopped
	// sending it new requests, so the ones it already has can finish. Docker's
	// own stop timeout follows it.
	retireGrace = 5 * time.Second
	// retireRetry spaces out attempts on a container that could not be
	// removed, so a permanent refusal does not fill the log.
	retireRetry = 10 * time.Minute
)

// RouteTable reports whether Caddy is sending traffic to a host port.
// Implemented by *reconcilecaddy.Reconciler.
type RouteTable interface{ RoutesTo(hostPort int) bool }

// StartSupersededContainerLoop removes the containers that newer deploys have
// replaced, until ctx is done.
//
// A deploy must not do this itself. It only asks Caddy to switch, and Caddy
// does so a moment later: removing the old container at cutover sent visitors
// to a port nothing was listening on. Working from database state also means a
// restart between cutover and removal leaves nothing behind.
func StartSupersededContainerLoop(ctx context.Context, log *slog.Logger, store *repository.Store, dockerClient *mobyclient.Client, routes RouteTable) {
	retirer := &containerRetirer{log: log, store: store, docker: dockerClient, routes: routes}
	go func() {
		for {
			retirer.pass(ctx, time.Now())
			select {
			case <-ctx.Done():
				return
			case <-time.After(retireInterval):
			}
		}
	}()
}

type containerRetirer struct {
	log    *slog.Logger
	store  *repository.Store
	docker *mobyclient.Client
	routes RouteTable
	// due holds when each waiting container may be removed, by row id.
	due map[string]time.Time
}

func (r *containerRetirer) pass(ctx context.Context, now time.Time) {
	candidates, err := r.store.ListSupersededDeployContainers(ctx)
	if err != nil {
		if ctx.Err() == nil {
			r.log.Warn("list superseded containers failed", "error", err)
		}
		return
	}
	retired := false
	due := make(map[string]time.Time, len(candidates))
	for _, candidate := range candidates {
		if r.routes.RoutesTo(candidate.HostPort) {
			continue
		}
		at, waiting := r.due[candidate.ContainerRowID]
		if !waiting {
			at = now.Add(retireGrace)
		} else if !now.Before(at) {
			if removeOwnedDeployContainer(ctx, r.log, r.store, r.docker, candidate) {
				retired = true
				continue
			}
			at = now.Add(retireRetry)
		}
		due[candidate.ContainerRowID] = at
	}
	r.due = due
	if retired {
		removeUnusedAppNetworks(ctx, r.log, r.store, r.docker)
		// The old container may have been the last one with a removed folder.
		if _, err := RemoveDeletedAppVolumes(ctx, r.log, r.store, r.docker); err != nil {
			r.log.Warn("delete removed app storage failed", "error", err)
		}
	}
}
