package services

import (
	"testing"
	"time"
)

func TestNextScheduledTimeUsesConfiguredTimezone(t *testing.T) {
	after := time.Date(2026, 7, 16, 22, 0, 0, 0, time.UTC)
	next, err := NextScheduledTime("0 2 * * *", "Africa/Lagos", after)
	if err != nil {
		t.Fatal(err)
	}
	// 02:00 in Lagos is 01:00 UTC.
	want := time.Date(2026, 7, 17, 1, 0, 0, 0, time.UTC)
	if !next.Equal(want) {
		t.Fatalf("next=%s want=%s", next, want)
	}
}

func TestNextScheduledTimeRejectsInvalidInput(t *testing.T) {
	for _, schedule := range []string{"", "not a cron", "0 0 31 2 *"} {
		if next, err := NextScheduledTime(schedule, "UTC", time.Now()); err == nil {
			t.Errorf("%q = %s, want refused", schedule, next)
		}
	}
	if _, err := NextScheduledTime("0 2 * * *", "Mars/Olympus", time.Now()); err == nil {
		t.Fatal("invalid timezone was accepted")
	}
}
