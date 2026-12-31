package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/hostmetrics"
	"github.com/furious-fury/HostForge/internal/repository"
)

func TestAverageHostMinuteUsesOnlyItsMinute(t *testing.T) {
	now := time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC)
	sample := func(ago time.Duration, cpu float64) hostmetrics.Sample {
		return hostmetrics.Sample{
			At: now.Add(-ago), CPUPct: cpu, RatesReady: true, Mem: hostmetrics.MemSample{UsedPct: 40},
			Disks: []hostmetrics.DiskUsage{{Mount: "/boot", UsedPct: 90}, {Mount: "/", UsedPct: 30}},
			Net:   []hostmetrics.NetSample{{Iface: "eth0", RxBps: 100, TxBps: 10}, {Iface: "eth1", RxBps: 50, TxBps: 5}},
		}
	}
	first := sample(20*time.Second, 99)
	first.RatesReady = false
	broken := sample(15*time.Second, 99)
	broken.Err = "no /proc"

	item, ok := averageHostMinute([]hostmetrics.Sample{sample(2*time.Minute, 99), first, broken, sample(10*time.Second, 10), sample(0, 30)}, now)
	if !ok || item.CPUPct != 20 || item.MemoryPct != 40 || item.DiskPct != 30 || item.RxBps != 150 || item.TxBps != 15 {
		t.Fatalf("ok=%t item=%+v", ok, item)
	}
	if _, ok := averageHostMinute([]hostmetrics.Sample{first, broken}, now); ok {
		t.Fatal("a minute without numbers must stay a gap")
	}
}

func TestObservabilityHoursAreChecked(t *testing.T) {
	s := newAPITestServer(t)
	for _, path := range []string{"summary", "server", "request-history", "deploys"} {
		for _, hours := range []string{"0", "721", "week"} {
			recorder := httptest.NewRecorder()
			s.handleObservabilityRoutes(recorder, httptest.NewRequest(http.MethodGet, "/api/observability/"+path+"?hours="+hours, nil))
			assertAPIError(t, recorder, http.StatusBadRequest, "invalid_hours")
		}
	}
}

// Leaving a page cancels its requests, and the cancelled work ends in an error.
func TestCancelledRequestIsNotAFailure(t *testing.T) {
	s := newAPITestServer(t)
	fail := s.withRequestContext(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusInternalServerError) })
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	fail(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/api/cancelled", nil).WithContext(ctx))
	fail(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/api/broken", nil))
	rows, _, err := s.store.ListHTTPRequestsFiltered(context.Background(), repository.HTTPRequestFilter{})
	if err != nil || len(rows) != 1 || rows[0].Path != "/api/broken" {
		t.Fatalf("rows=%+v err=%v", rows, err)
	}
}

// The health check calls the webhook address and expects an error. That is not
// a failed request.
func TestOwnWebhookCheckIsNotARequestRecord(t *testing.T) {
	s := newAPITestServer(t)
	s.cfg.WebhookBasePath = "/hooks/github"
	handler := s.withRequestContext(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			w.WriteHeader(http.StatusMethodNotAllowed)
		}
	})
	handler(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/hooks/github", nil))
	handler(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/hooks/github", nil))
	rows, _, err := s.store.ListHTTPRequestsFiltered(context.Background(), repository.HTTPRequestFilter{Path: "/HOOKS"})
	if err != nil || len(rows) != 1 || rows[0].Method != http.MethodPost {
		t.Fatalf("rows=%+v err=%v", rows, err)
	}
}
