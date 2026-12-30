package repository

import (
	"context"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/models"
)

func TestHostHistoryKeepsPeaksAndDropsOldMinutes(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Minute)
	for _, minute := range []struct {
		ago time.Duration
		cpu float64
	}{{31 * 24 * time.Hour, 77}, {25 * time.Hour, 66}, {3 * time.Hour, 5}, {time.Hour, 90}, {0, 1}, {0, 10}} {
		if err := store.SaveHostMetricMinute(ctx, HostMetricMinute{At: now.Add(-minute.ago), CPUPct: minute.cpu}); err != nil {
			t.Fatal(err)
		}
	}
	list := func(length time.Duration) []HostMetricMinute {
		t.Helper()
		items, err := store.ListHostHistory(ctx, now.Add(-length), length)
		if err != nil {
			t.Fatal(err)
		}
		return items
	}
	day := list(24 * time.Hour)
	if len(day) != 3 || day[0].CPUPct != 5 || day[1].CPUPct != 90 || day[2].CPUPct != 10 || !day[2].At.Equal(now) {
		t.Fatalf("day=%+v", day)
	}
	// One part of 30 days is 3 hours. The minute from 31 days ago is gone.
	peak := 0.0
	for _, item := range list(HostMetricRetention) {
		peak = max(peak, item.CPUPct)
		if item.CPUPct == 77 {
			t.Fatal("an old minute was kept")
		}
	}
	if peak != 90 {
		t.Fatalf("peak=%v", peak)
	}
}

func TestSummarizeDeploysTimesOnlyWhatWorked(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	app, err := store.CreateApplication(ctx, "Shop", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := store.ListApplicationEnvironments(ctx, app.ID)
	if err != nil {
		t.Fatal(err)
	}
	service, err := store.CreateService(ctx, CreateServiceInput{ApplicationID: app.ID, Name: "web", RepoURL: "https://github.com/acme/shop.git", InternalPort: 3000})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	for _, deploy := range []struct {
		status string
		result string
		build  int64
	}{{"SUCCESS", "ok", 20_000}, {"SUCCESS", "ok", 60_000}, {"SUCCESS", "ok", 30_000}, {"FAILED", "failed", 500}, {"CANCELLED", "cancelled", 100}} {
		item, err := store.CreateServiceDeployment(ctx, CreateServiceDeploymentInput{ServiceID: service.ID, EnvironmentID: environments[0].ID})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := store.db.ExecContext(ctx, `UPDATE deployments SET status=? WHERE id=?`, deploy.status, item.ID); err != nil {
			t.Fatal(err)
		}
		for step, duration := range map[string]int64{"railpack_build": deploy.build, "deploy_total": deploy.build + 1000} {
			if err := store.InsertDeployStep(ctx, models.DeployStepRecord{DeploymentID: item.ID, ServiceID: service.ID, Step: step, Status: deploy.result, DurationMS: duration, StartedAt: now, EndedAt: now}); err != nil {
				t.Fatal(err)
			}
		}
	}

	stats, err := store.SummarizeDeploys(ctx, DeployStatsFilter{Since: now.Add(-time.Hour), ApplicationID: app.ID, ServiceID: service.ID})
	if err != nil {
		t.Fatal(err)
	}
	if stats.Ended != 4 || stats.Failed != 1 || stats.TypicalMS != 31_000 || stats.LongestMS != 61_000 || len(stats.Times) != 3 {
		t.Fatalf("stats=%+v", stats)
	}
	if len(stats.Steps) != 1 || stats.Steps[0] != (DeployStepStats{Step: "railpack_build", Failed: 1, TypicalMS: 30_000, LongestMS: 60_000}) {
		t.Fatalf("steps=%+v", stats.Steps)
	}
	other, err := store.SummarizeDeploys(ctx, DeployStatsFilter{Since: now.Add(-time.Hour), ApplicationID: "other"})
	if err != nil || other.Ended != 0 || len(other.Steps) != 0 {
		t.Fatalf("other=%+v err=%v", other, err)
	}
}
