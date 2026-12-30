package docker

import (
	"context"
	"strings"
	"time"

	"github.com/moby/moby/api/types/container"
	"github.com/moby/moby/client"
)

// AppState is what Docker says an app container does now. The status in the
// database only records what HostForge last did to the container.
type AppState string

const (
	AppRunning AppState = "running"
	// AppCrashing means the app ended by itself and Docker starts it again.
	AppCrashing AppState = "crashing"
	AppStopped  AppState = "stopped"
	// AppFinished means the container did its work and ended without an error,
	// and that Docker does not start it again. Only a part of a Docker Compose
	// app can do that.
	AppFinished AppState = "finished"
	// AppMissing means the container is gone, so only a deploy brings it back.
	AppMissing AppState = "missing"
)

// crashRecovery is how long a restarted app must stay up to count as running.
// Docker waits up to a minute between restarts, so an app in a crash loop is
// often up for a moment.
const crashRecovery = time.Minute

// AppRuntime is one look at an app container.
type AppRuntime struct {
	State AppState `json:"state"`
	// Restarts counts how often Docker started the app again after it ended by
	// itself. A restart from HostForge sets it back to zero.
	Restarts int `json:"restarts"`
	// ExitCode is set only while the app is down.
	ExitCode    int  `json:"exit_code,omitempty"`
	OutOfMemory bool `json:"out_of_memory,omitempty"`
}

// InspectApp asks Docker what an app container does now. An error means that
// Docker did not answer, not that the app is down.
func InspectApp(ctx context.Context, cli *client.Client, containerID string) (AppRuntime, error) {
	result, err := cli.ContainerInspect(ctx, strings.TrimSpace(containerID), client.ContainerInspectOptions{})
	if IsNotFound(err) {
		return AppRuntime{State: AppMissing}, nil
	}
	if err != nil {
		return AppRuntime{}, err
	}
	return inspectedRuntime(result.Container, time.Now()), nil
}

func inspectedRuntime(inspected container.InspectResponse, now time.Time) AppRuntime {
	runtime := appRuntime(inspected.State, inspected.RestartCount, now)
	if runtime.State == AppStopped && runtime.ExitCode == 0 && inspected.State != nil && inspected.State.Status == container.StateExited &&
		inspected.HostConfig != nil && (inspected.HostConfig.RestartPolicy.IsNone() || inspected.HostConfig.RestartPolicy.IsOnFailure()) {
		runtime.State = AppFinished
	}
	return runtime
}

func appRuntime(state *container.State, restarts int, now time.Time) AppRuntime {
	runtime := AppRuntime{State: AppStopped, Restarts: restarts}
	if state == nil {
		return runtime
	}
	runtime.OutOfMemory = state.OOMKilled
	switch state.Status {
	case container.StateRunning:
		runtime.State = AppRunning
		startedAt, err := time.Parse(time.RFC3339Nano, state.StartedAt)
		if restarts > 0 && err == nil && now.Sub(startedAt) < crashRecovery {
			runtime.State = AppCrashing
		}
		return runtime
	case container.StateRestarting:
		runtime.State = AppCrashing
	}
	runtime.ExitCode = state.ExitCode
	return runtime
}
