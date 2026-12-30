package services

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/dockertest"
	"github.com/furious-fury/HostForge/internal/repository"
)

func TestCleanupRemovesOnlyWhatNothingNeeds(t *testing.T) {
	ctx := t.Context()
	cfg, store, target := buildTestDeployTarget(t, "cleanup")
	cfg.RailpackArtifactsDir = t.TempDir()
	deploy := func(status string) DeployJob {
		job, err := PrepareServiceDeploy(ctx, cfg, store, target, "manual", "operator", "", "")
		if err != nil {
			t.Fatal(err)
		}
		if err := store.UpdateDeploymentStatus(ctx, job.Deployment.ID, status, ""); err != nil {
			t.Fatal(err)
		}
		return job
	}
	old, live, building, recent := deploy("FAILED"), deploy("SUCCESS"), deploy("BUILDING"), deploy("FAILED")
	if err := store.ActivateServiceDeployment(ctx, target.Service.ID, target.Environment.ID, live.Deployment.ID); err != nil {
		t.Fatal(err)
	}

	longAgo := time.Now().AddDate(0, 0, -100)
	write := func(path, text string, at time.Time) string {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(path, at, at); err != nil {
			t.Fatal(err)
		}
		return path
	}
	folder := func(path string, at time.Time) string {
		write(filepath.Join(path, "file"), "12345", at)
		if err := os.Chtimes(path, at, at); err != nil {
			t.Fatal(err)
		}
		return path
	}
	logs, worktrees, id := cfg.LogsDir(), cfg.WorktreesDir(), strings.Repeat("a", 32)
	gone := []string{
		write(old.LogsPath, "1234567", longAgo),
		write(filepath.Join(logs, id+".log"), "123", longAgo),
		folder(filepath.Join(worktrees, id), longAgo),
		folder(filepath.Join(worktrees, ".hostforge-build-secrets-1"), longAgo),
		folder(filepath.Join(cfg.RailpackArtifactsDir, "deployment-1"), longAgo),
	}
	stays := []string{
		write(live.LogsPath, "live", longAgo),
		write(building.LogsPath, "building", longAgo),
		write(recent.LogsPath, "recent", time.Now()),
		// The logs folder can be /var/log.
		write(filepath.Join(logs, "syslog.log"), "not ours", longAgo),
		write(filepath.Join(logs, id), "not ours", longAgo),
		folder(live.Worktree, longAgo),
		folder(filepath.Join(worktrees, ".hostforge-build-secrets-2"), time.Now()),
		folder(filepath.Join(cfg.RailpackArtifactsDir, "other"), longAgo),
	}

	size := "9000"
	cleaner := NewCleaner(slog.New(slog.NewTextHandler(io.Discard, nil)), cfg, store, dockertest.NewClient(t, func(request *http.Request) (*http.Response, error) {
		switch path := request.URL.Path; {
		case strings.HasSuffix(path, "/system/df"):
			return dockertest.Response(request, http.StatusOK, `{"LayersSize":`+size+`,"Images":[]}`), nil
		case strings.HasSuffix(path, "/images/json"):
			return dockertest.Response(request, http.StatusOK, `[{"Id":"1","RepoTags":["hostforge/gone:1"]},{"Id":"2","RepoTags":["`+live.ImageRef+`"]}]`), nil
		case request.Method == http.MethodDelete:
			if !strings.Contains(path, "hostforge/gone:1") {
				t.Errorf("deleted %s", path)
			}
			size = "8000"
			return dockertest.Response(request, http.StatusOK, `[]`), nil
		}
		return nil, errors.New("not expected: " + request.URL.Path)
	}))
	cleaner.pruneCache = func(_ context.Context, keep int64) (int64, error) {
		if keep != 5<<30 {
			t.Errorf("kept %d bytes of build cache", keep)
		}
		return 0, errors.New("BuildKit is off")
	}
	got := cleaner.clean(ctx, repository.ServerSettings{ImagesKept: 1, BuildLogDays: 90, BuildCacheBytes: 5 << 30}, time.Now())
	// 1000 of the image, 10 of the logs and 5 of each folder. One part that
	// fails stops no other.
	if got.Images != 1 || got.BuildLogs != 2 || got.Folders != 3 || got.FreedBytes != 1025 || !slices.Equal(got.Failed, []string{cleanupBuildCache}) {
		t.Errorf("result=%+v", got)
	}
	for _, path := range gone {
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Errorf("%s is still there", path)
		}
	}
	for _, path := range stays {
		if _, err := os.Stat(path); err != nil {
			t.Errorf("%s: %v", path, err)
		}
	}

	// 0 days keeps every log.
	kept := write(old.LogsPath, "again", longAgo)
	cleaner.clean(ctx, repository.ServerSettings{ImagesKept: 1, BuildCacheBytes: 5 << 30}, time.Now())
	if _, err := os.Stat(kept); err != nil {
		t.Errorf("deleted a log that must stay: %v", err)
	}
}

func TestCleanupRunsAsOftenAsTheSettingsSay(t *testing.T) {
	ctx := t.Context()
	cfg, store, _ := buildTestDeployTarget(t, "cleanup-due")
	cfg.ImageGCIntervalSeconds = 3600
	cleaner := NewCleaner(slog.New(slog.NewTextHandler(io.Discard, nil)), cfg, store, nil)
	now := time.Now()
	due := func(after time.Duration, want bool) {
		t.Helper()
		if got, err := cleaner.due(ctx, now.Add(after)); err != nil || got != want {
			t.Errorf("due after %s: %v %v, want %v", after, got, err, want)
		}
	}
	due(0, true)
	want := repository.CleanupResult{FinishedAt: now.UTC(), FreedBytes: 5, Images: 1, Containers: 2, BuildLogs: 3, Folders: 4, Failed: []string{"images", "folders"}}
	if err := store.SaveCleanup(ctx, want); err != nil {
		t.Fatal(err)
	}
	if got, err := store.LastCleanup(ctx); err != nil || !got.FinishedAt.Equal(want.FinishedAt) || got.FreedBytes != 5 || got.Folders != 4 || !slices.Equal(got.Failed, want.Failed) {
		t.Fatalf("saved %+v %v", got, err)
	}
	due(59*time.Minute, false)
	due(time.Hour, true)
	save := func(hours int) {
		if err := store.SaveServerSettings(ctx, repository.ServerSettingsChange{CleanupHours: &hours}); err != nil {
			t.Fatal(err)
		}
	}
	save(24)
	due(23*time.Hour, false)
	due(24*time.Hour, true)
	save(0)
	due(1000*time.Hour, false)
}

func TestPrunedBytes(t *testing.T) {
	if got, err := prunedBytes([]byte("{\"id\":\"a\",\"size\":8192}\n{\"id\":\"b\",\"size\":31465472}\n\n")); err != nil || got != 31473664 {
		t.Errorf("got %d %v", got, err)
	}
	if got, err := prunedBytes([]byte("\n")); err != nil || got != 0 {
		t.Errorf("nothing pruned: %d %v", got, err)
	}
	if _, err := prunedBytes([]byte("not json")); err == nil {
		t.Error("an answer that is not JSON must be an error")
	}
}
