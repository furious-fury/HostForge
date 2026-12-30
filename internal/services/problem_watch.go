package services

import (
	"context"
	"fmt"
	"log/slog"
	"math"
	"strings"
	"time"

	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
	mobyclient "github.com/moby/moby/client"
)

const (
	problemWatchInterval = 30 * time.Second
	// Docker that hangs must not stop the watch.
	dockerAnswer = 10 * time.Second
	// An app must be down, or up again, for this long before it counts. A
	// restart by the operator or a new deploy is over sooner.
	appSettled = 2 * time.Minute
	// An app that goes up and down all day counts as one problem per hour.
	appProblemEvery = time.Hour

	// The disk counts as almost full this far above the space that a deploy
	// needs, and as fine again a bit higher, so it does not go back and forth.
	diskWarningAbove = 5 << 30
	diskFineAbove    = 7 << 30
)

// Event types that only the watch writes.
const (
	AppHealthEvent  = "app_health"
	ServerDiskEvent = "server_disk"
)

// problemWatch looks at the apps and the disk all the time, and writes an event
// when one gets a problem and when it is over. Everything else asks Docker only
// while somebody has a page open.
type problemWatch struct {
	log       *slog.Logger
	store     *repository.Store
	inspect   func(context.Context, string) (docker.AppRuntime, error)
	freeBytes func(context.Context) (int64, error)
	minFree   int64

	apps       map[string]*watchedApp
	diskFull   bool
	diskLoaded bool
}

type watchedApp struct {
	// Zero when the app is not in that state.
	downSince, upSince time.Time
	// problem is true from the event that it is down until it runs again.
	problem bool
	// reportedAt is when it last got a problem.
	reportedAt time.Time
}

// StartProblemWatch runs until ctx ends.
func StartProblemWatch(ctx context.Context, log *slog.Logger, cfg *config.Config, store *repository.Store, dockerClient *mobyclient.Client) {
	watch := &problemWatch{
		log: log.With("component", "problem_watch"), store: store, minFree: cfg.RailpackMinFreeDiskBytes,
		inspect: func(ctx context.Context, containerID string) (docker.AppRuntime, error) {
			ctx, cancel := context.WithTimeout(ctx, dockerAnswer)
			defer cancel()
			return docker.InspectApp(ctx, dockerClient, containerID)
		},
		freeBytes: func(ctx context.Context) (int64, error) {
			ctx, cancel := context.WithTimeout(ctx, dockerAnswer)
			defer cancel()
			return freeBuildBytes(ctx, dockerClient, cfg)
		},
		apps: map[string]*watchedApp{},
	}
	go func() {
		ticker := time.NewTicker(problemWatchInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				watch.checkApps(ctx, now)
				watch.checkDisk(ctx)
			}
		}
	}()
}

// freeBuildBytes is the free space of the fullest disk that a deploy writes to.
func freeBuildBytes(ctx context.Context, dockerClient *mobyclient.Client, cfg *config.Config) (int64, error) {
	dockerRoot, err := dockerStorageRoot(ctx, dockerClient)
	if err != nil {
		return 0, err
	}
	free := int64(math.MaxInt64)
	for _, path := range buildDiskPaths(cfg, dockerRoot, cfg.LogsDir()) {
		available, err := availableFilesystemBytes(path)
		if err != nil {
			return 0, fmt.Errorf("measure free disk space at %s: %w", path, err)
		}
		free = min(free, available)
	}
	return free, nil
}

func (w *problemWatch) checkApps(ctx context.Context, now time.Time) {
	targets, err := w.store.ListActiveServiceMetricTargets(ctx)
	if err != nil {
		w.log.Warn("list apps failed", "error", err)
		return
	}
	seen := make(map[string]*watchedApp, len(targets))
	for len(targets) > 0 {
		target := targets[0]
		// The containers of one app are next to each other.
		parts := targets[:1]
		for len(parts) < len(targets) && targets[len(parts)].ServiceID == target.ServiceID && targets[len(parts)].EnvironmentID == target.EnvironmentID {
			parts = targets[:len(parts)+1]
		}
		targets = targets[len(parts):]
		key := target.ServiceID + "/" + target.EnvironmentID
		app := w.apps[key]
		if app == nil {
			last, err := w.store.LastEventResult(ctx, AppHealthEvent, "", target.ServiceID, target.EnvironmentID, 0)
			if err != nil {
				w.log.Warn("read app problem failed", "error", err)
				continue
			}
			app = &watchedApp{problem: last.Failed}
			if last.Failed {
				app.reportedAt = last.At
			}
		}
		seen[key] = app
		runtime, down, finished, err := w.inspectParts(ctx, parts)
		if err != nil {
			// Docker did not answer, which says nothing about the app.
			continue
		}
		if runtime.State == docker.AppStopped || len(finished) > 0 {
			// A deploy stops the old version of an app with storage. The deploy
			// has its own message when it fails.
			if deploying, err := w.store.ServiceIsDeploying(ctx, target.ServiceID, target.EnvironmentID); err != nil || deploying {
				app.downSince = time.Time{}
				continue
			}
		}
		for _, part := range finished {
			if err := w.store.UpdateContainerStatus(ctx, part.ContainerRowID, "FINISHED"); err != nil {
				w.log.Warn("mark part finished failed", "error", err)
			}
		}
		w.checkApp(ctx, down, app, runtime, now)
	}
	// An app that was stopped or deleted on purpose starts over.
	w.apps = seen
}

// inspectParts looks at the containers of one app. It returns the state of the
// first one that is down, and the ones that did their work.
func (w *problemWatch) inspectParts(ctx context.Context, parts []repository.ActiveServiceMetricTarget) (worst docker.AppRuntime, down repository.ActiveServiceMetricTarget, finished []repository.ActiveServiceMetricTarget, err error) {
	worst, down = docker.AppRuntime{State: docker.AppRunning}, parts[0]
	for _, part := range parts {
		runtime, inspectErr := w.inspect(ctx, part.DockerContainerID)
		switch {
		case inspectErr != nil:
			err = inspectErr
		case runtime.State == docker.AppFinished:
			finished = append(finished, part)
		case runtime.State != docker.AppRunning && worst.State == docker.AppRunning:
			worst, down = runtime, part
		}
	}
	if worst.State != docker.AppRunning {
		// One part that is down is enough to know.
		err = nil
	}
	return worst, down, finished, err
}

func (w *problemWatch) checkApp(ctx context.Context, target repository.ActiveServiceMetricTarget, app *watchedApp, runtime docker.AppRuntime, now time.Time) {
	if runtime.State == docker.AppRunning {
		if app.upSince.IsZero() {
			app.upSince = now
		}
		if now.Sub(app.upSince) < appSettled {
			return
		}
		app.downSince = time.Time{}
		if app.problem && w.record(ctx, AppHealthEvent, target, "success", "App runs again", "") {
			app.problem = false
		}
		return
	}
	app.upSince = time.Time{}
	if app.downSince.IsZero() {
		app.downSince = now
	}
	if app.problem || now.Sub(app.downSince) < appSettled || now.Sub(app.reportedAt) < appProblemEvery {
		return
	}
	message := "App is not running"
	if runtime.State == docker.AppCrashing {
		message = "App keeps crashing"
	}
	reason := appProblemReason(runtime)
	if target.Part != "" {
		reason = strings.TrimSpace("This is about the part " + target.Part + ". " + reason)
	}
	if w.record(ctx, AppHealthEvent, target, "failed", message, reason) {
		app.problem, app.reportedAt = true, now
	}
}

func appProblemReason(runtime docker.AppRuntime) string {
	switch {
	case runtime.State == docker.AppMissing:
		return "Its container is gone. Deploy it again."
	case runtime.OutOfMemory:
		return "It ran out of memory."
	case runtime.ExitCode != 0:
		return fmt.Sprintf("It ended with exit code %d.", runtime.ExitCode)
	default:
		return ""
	}
}

func (w *problemWatch) checkDisk(ctx context.Context) {
	if !w.diskLoaded {
		last, err := w.store.LastEventResult(ctx, ServerDiskEvent, "", "", "", 0)
		if err != nil {
			w.log.Warn("read disk problem failed", "error", err)
			return
		}
		w.diskFull, w.diskLoaded = last.Failed, true
	}
	free, err := w.freeBytes(ctx)
	if err != nil {
		w.log.Debug("measure free disk space failed", "error", err)
		return
	}
	none := repository.ActiveServiceMetricTarget{}
	detail := fmt.Sprintf("%.1f GB is free.", float64(free)/(1<<30))
	switch {
	case !w.diskFull && free < w.minFree+diskWarningAbove:
		if w.minFree > 0 {
			detail += fmt.Sprintf(" Deploys stop below %.0f GB.", float64(w.minFree)/(1<<30))
		}
		w.diskFull = w.record(ctx, ServerDiskEvent, none, "failed", "Disk is almost full", detail)
	case w.diskFull && free >= w.minFree+diskFineAbove:
		w.diskFull = !w.record(ctx, ServerDiskEvent, none, "success", "Disk has enough space again", detail)
	}
}

func (w *problemWatch) record(ctx context.Context, eventType string, target repository.ActiveServiceMetricTarget, status, message, detail string) bool {
	applicationID := ""
	if target.ServiceID != "" {
		service, err := w.store.GetService(ctx, target.ServiceID)
		if err != nil {
			w.log.Warn("read service failed", "service_id", target.ServiceID, "error", err)
			return false
		}
		applicationID = service.ApplicationID
	}
	err := w.store.RecordPlatformEvent(ctx, repository.PlatformEventInput{
		ApplicationID: applicationID, ServiceID: target.ServiceID, EnvironmentID: target.EnvironmentID, DeploymentID: target.DeploymentID,
		EventType: eventType, Status: status, Actor: "hostforge", Message: message, Detail: detail,
	})
	if err != nil {
		w.log.Warn("record problem failed", "error", err)
		return false
	}
	return true
}
