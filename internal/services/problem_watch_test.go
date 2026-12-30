package services

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"slices"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
)

type watchTest struct {
	*testing.T
	watch      *problemWatch
	now        time.Time
	runtime    docker.AppRuntime
	runtimeErr error
	free       int64
}

func newWatchTest(t *testing.T) *watchTest {
	store, _, _ := seedSweepFixture(t)
	test := &watchTest{T: t, now: time.Now(), runtime: docker.AppRuntime{State: docker.AppRunning}, free: 100 << 30}
	test.restart(store)
	return test
}

// restart is a new start of HostForge with the same data.
func (test *watchTest) restart(store *repository.Store) {
	test.watch = &problemWatch{
		log: slog.New(slog.NewTextHandler(io.Discard, nil)), store: store, minFree: 10 << 30, apps: map[string]*watchedApp{},
		inspect:   func(context.Context, string) (docker.AppRuntime, error) { return test.runtime, test.runtimeErr },
		freeBytes: func(context.Context) (int64, error) { return test.free, nil },
	}
}

// pass lets time go by, with a check every 30 seconds.
func (test *watchTest) pass(duration time.Duration) {
	for end := test.now.Add(duration); test.now.Before(end); {
		test.now = test.now.Add(problemWatchInterval)
		test.watch.checkApps(test.Context(), test.now)
	}
}

func (test *watchTest) wantEvents(eventType string, want ...string) {
	test.Helper()
	events, err := test.watch.store.ListPlatformEvents(test.Context(), "", "", eventType, 50)
	if err != nil {
		test.Fatal(err)
	}
	got := []string{}
	for _, event := range slices.Backward(events) {
		got = append(got, event.Status+": "+event.Message+" "+event.Detail)
	}
	if !slices.Equal(got, want) {
		test.Fatalf("events=%q, want %q", got, want)
	}
}

const (
	crashEvent = "failed: App keeps crashing It ended with exit code 2."
	againEvent = "success: App runs again "
)

func TestCrashIsReportedOnceAndAgainWhenItRuns(t *testing.T) {
	test := newWatchTest(t)
	crash := docker.AppRuntime{State: docker.AppCrashing, ExitCode: 2}

	// A restart is over before anybody needs to know.
	test.runtime = crash
	test.pass(time.Minute)
	test.runtime = docker.AppRuntime{State: docker.AppRunning}
	test.pass(5 * time.Minute)
	test.wantEvents(AppHealthEvent)

	// Docker starts it again and again, so it looks fine for a moment.
	for range 5 {
		test.runtime = crash
		test.pass(time.Minute)
		test.runtime = docker.AppRuntime{State: docker.AppRunning}
		test.pass(time.Minute)
	}
	test.runtime = crash
	test.pass(10 * time.Minute)
	test.wantEvents(AppHealthEvent, crashEvent)

	test.runtime = docker.AppRuntime{State: docker.AppRunning}
	test.pass(5 * time.Minute)
	test.wantEvents(AppHealthEvent, crashEvent, againEvent)

	// The same problem in the same hour waits.
	test.runtime = crash
	test.pass(20 * time.Minute)
	test.wantEvents(AppHealthEvent, crashEvent, againEvent)
	test.pass(time.Hour)
	test.wantEvents(AppHealthEvent, crashEvent, againEvent, crashEvent)
}

func TestCrashIsRememberedAfterARestartOfHostForge(t *testing.T) {
	test := newWatchTest(t)
	test.runtime = docker.AppRuntime{State: docker.AppCrashing, ExitCode: 2}
	test.pass(5 * time.Minute)
	test.restart(test.watch.store)
	test.pass(5 * time.Minute)
	test.wantEvents(AppHealthEvent, crashEvent)
	test.runtime = docker.AppRuntime{State: docker.AppRunning}
	test.pass(5 * time.Minute)
	test.wantEvents(AppHealthEvent, crashEvent, againEvent)
}

func TestNoCrashWithoutAnAnswerFromDockerOrAfterAStop(t *testing.T) {
	test := newWatchTest(t)
	test.runtimeErr = errors.New("docker is not running")
	test.pass(10 * time.Minute)
	test.wantEvents(AppHealthEvent)

	test.runtimeErr = nil
	test.runtime = docker.AppRuntime{State: docker.AppStopped}
	targets, err := test.watch.store.ListActiveServiceMetricTargets(t.Context())
	if err != nil || len(targets) != 1 {
		t.Fatalf("targets=%+v err=%v", targets, err)
	}
	if err := test.watch.store.SetServiceDesiredState(t.Context(), targets[0].ServiceID, targets[0].EnvironmentID, "stopped"); err != nil {
		t.Fatal(err)
	}
	test.pass(10 * time.Minute)
	test.wantEvents(AppHealthEvent)
}

func TestDiskIsReportedOnceUntilThereIsClearlyMoreSpace(t *testing.T) {
	test := newWatchTest(t)
	check := func(freeGB int64) {
		test.free = freeGB << 30
		test.watch.checkDisk(t.Context())
	}
	full := "failed: Disk is almost full 14.0 GB is free. Deploys stop below 10 GB."
	check(15)
	test.wantEvents(ServerDiskEvent)
	check(14)
	check(12)
	check(16)
	test.restart(test.watch.store)
	check(14)
	test.wantEvents(ServerDiskEvent, full)
	check(17)
	check(18)
	test.wantEvents(ServerDiskEvent, full, "success: Disk has enough space again 17.0 GB is free.")
}
