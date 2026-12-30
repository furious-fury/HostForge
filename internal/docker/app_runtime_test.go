package docker

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/moby/moby/api/types/container"
)

func TestAppRuntime(t *testing.T) {
	now := time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)
	startedAgo := func(ago time.Duration) string { return now.Add(-ago).Format(time.RFC3339Nano) }

	for name, test := range map[string]struct {
		state    *container.State
		restarts int
		want     AppRuntime
	}{
		"running since its deploy": {
			state: &container.State{Status: container.StateRunning, StartedAt: startedAgo(time.Second)},
			want:  AppRuntime{State: AppRunning},
		},
		"up for a moment in a crash loop": {
			state: &container.State{Status: container.StateRunning, StartedAt: startedAgo(5 * time.Second)}, restarts: 4,
			want: AppRuntime{State: AppCrashing, Restarts: 4},
		},
		"recovered from a crash": {
			state: &container.State{Status: container.StateRunning, StartedAt: startedAgo(2 * time.Minute)}, restarts: 1,
			want: AppRuntime{State: AppRunning, Restarts: 1},
		},
		"waiting for its next restart": {
			state: &container.State{Status: container.StateRestarting, ExitCode: 137, OOMKilled: true}, restarts: 2,
			want: AppRuntime{State: AppCrashing, Restarts: 2, ExitCode: 137, OutOfMemory: true},
		},
		"stopped outside HostForge": {
			state: &container.State{Status: container.StateExited, ExitCode: 143},
			want:  AppRuntime{State: AppStopped, ExitCode: 143},
		},
		"no state": {want: AppRuntime{State: AppStopped}},
	} {
		t.Run(name, func(t *testing.T) {
			if got := appRuntime(test.state, test.restarts, now); got != test.want {
				t.Fatalf("got %+v, want %+v", got, test.want)
			}
		})
	}
}

func TestInspectAppTellsMissingFromNoAnswer(t *testing.T) {
	status := http.StatusNotFound
	cli := newDockerHTTPTestClient(t, func(request *http.Request) (*http.Response, error) {
		return dockerResponse(request, status, `{"message":"no"}`), nil
	})

	runtime, err := InspectApp(context.Background(), cli, "gone")
	if err != nil || runtime.State != AppMissing {
		t.Fatalf("removed container = %+v, %v; want missing", runtime, err)
	}
	status = http.StatusInternalServerError
	if runtime, err := InspectApp(context.Background(), cli, "any"); err == nil {
		t.Fatalf("Docker error reported as %+v", runtime)
	}
}
