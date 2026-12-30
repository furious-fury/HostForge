package repository

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/models"
)

func TestRequestMinutesOutliveTheRequests(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Minute).Add(20 * time.Second)
	insert := func(ago time.Duration, duration int64) {
		t.Helper()
		if err := store.InsertHTTPRequest(ctx, models.HTTPRequestRecord{RequestID: fmt.Sprint(ago, duration), Method: "GET", Path: "/api/x", Status: 200, DurationMS: duration, StartedAt: now.Add(-ago)}); err != nil {
			t.Fatal(err)
		}
	}
	insert(30*time.Second, 5)  // the last full minute
	insert(40*time.Second, 90) // the last full minute
	insert(10*time.Second, 7)  // the minute that still runs
	if _, err := store.db.ExecContext(ctx, `INSERT INTO request_minutes(at,requests,p95_ms) VALUES(?,9,9)`, now.Add(-31*24*time.Hour).Unix()); err != nil {
		t.Fatal(err)
	}
	if err := store.SaveRequestMinutes(ctx, now); err != nil {
		t.Fatal(err)
	}
	// The kept requests are trimmed, and the timer looks at the minute again.
	if _, err := store.db.ExecContext(ctx, `DELETE FROM http_requests`); err != nil {
		t.Fatal(err)
	}
	if err := store.SaveRequestMinutes(ctx, now.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}

	items, err := store.ListRequestHistory(ctx, now.Add(-HostMetricRetention-48*time.Hour), time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 3 {
		t.Fatalf("items=%+v", items)
	}
	if items[0].Requests != 0 || items[0].P95MS != nil {
		t.Fatalf("a quiet minute has no time: %+v", items[0])
	}
	if items[1].Requests != 2 || items[1].P95MS == nil || *items[1].P95MS < 5 {
		t.Fatalf("the busy minute shrank: %+v", items[1])
	}
}
