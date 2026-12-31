package main

import (
	"fmt"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/furious-fury/HostForge/internal/config"
)

// /auth/session had no rate limiting (ADR-0002 §8.4); an attacker with
// network access could brute-force HOSTFORGE_API_TOKEN with unlimited
// attempts. This pins the fix: the limiter gates every POST, including
// ones with a correct token, before the (N+1)th attempt in a window.
func TestHandleSessionCreateRateLimited(t *testing.T) {
	s := newAPITestServer(t)
	s.cfg = &config.Config{
		APIToken:          "correct-token",
		SessionSecret:     "0123456789abcdef",
		SessionCookieName: "hf_session",
		SessionTTLMinutes: 60,
	}
	s.loginLimiter = newFixedWindowLimiter(2, time.Minute)

	for i := 0; i < 2; i++ {
		r := httptest.NewRequest("POST", "/auth/session", nil)
		r.Header.Set("Authorization", "Bearer correct-token")
		r.RemoteAddr = "203.0.113.9:5555"
		w := httptest.NewRecorder()
		s.handleSessionCreate(w, r)
		if w.Code != 200 {
			t.Fatalf("attempt %d: status=%d body=%s", i+1, w.Code, w.Body.String())
		}
	}

	r := httptest.NewRequest("POST", "/auth/session", nil)
	r.Header.Set("Authorization", "Bearer correct-token")
	r.RemoteAddr = "203.0.113.9:5555"
	w := httptest.NewRecorder()
	s.handleSessionCreate(w, r)
	if w.Code != 429 {
		t.Fatalf("3rd attempt: status=%d, want 429; body=%s", w.Code, w.Body.String())
	}

	// A different IP is unaffected by the first IP's window.
	r2 := httptest.NewRequest("POST", "/auth/session", nil)
	r2.Header.Set("Authorization", "Bearer correct-token")
	r2.RemoteAddr = "198.51.100.4:5555"
	w2 := httptest.NewRecorder()
	s.handleSessionCreate(w2, r2)
	if w2.Code != 200 {
		t.Fatalf("different IP: status=%d, want 200; body=%s", w2.Code, w2.Body.String())
	}
}

// Many addresses together must not use up the processor with password checks.
func TestSignInChecksOnePasswordAtATime(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var running, most, checks, refused atomic.Int32
		checker := passwordChecker{match: func(string, string) bool {
			if now := running.Add(1); now > most.Load() {
				most.Store(now)
			}
			defer running.Add(-1)
			checks.Add(1)
			time.Sleep(time.Second)
			return true
		}}
		var guesses sync.WaitGroup
		for range 20 {
			guesses.Go(func() {
				if _, checked := checker.matches(t.Context(), "hash", "guess"); !checked {
					refused.Add(1)
				}
			})
		}
		guesses.Wait()
		if most.Load() != 1 || checks.Load()+refused.Load() != 20 || refused.Load() < 10 {
			t.Fatalf("at once=%d checks=%d refused=%d", most.Load(), checks.Load(), refused.Load())
		}
		if matches, checked := checker.matches(t.Context(), "hash", "password"); !matches || !checked {
			t.Fatal("the owner cannot sign in after the attack")
		}
	})
}

func TestSignInUsesThePasswordChecker(t *testing.T) {
	test := newAccessTest(t)
	asked := false
	test.server.passwordChecks.match = func(string, string) bool { asked = true; return false }
	test.browser().want(401, "POST", "/auth/session", `{"password":"guess"}`, "")
	if !asked {
		t.Fatal("the sign-in checks passwords in another way")
	}
}

func TestLimiterForgetsOldCallers(t *testing.T) {
	limiter := newFixedWindowLimiter(1, time.Minute)
	now := time.Now()
	for i := range 1000 {
		limiter.Allow(fmt.Sprintf("203.0.%d.%d", i/250, i%250), now)
	}
	limiter.Allow("198.51.100.4", now.Add(2*time.Minute))
	if len(limiter.byIP) != 1 {
		t.Fatalf("the limiter still keeps %d callers", len(limiter.byIP))
	}
}

func TestLimiterCountsAnIPv6NetworkAsOneCaller(t *testing.T) {
	limiter := newFixedWindowLimiter(1, time.Minute)
	now := time.Now()
	if !limiter.Allow("2001:db8:1:2::1", now) || limiter.Allow("2001:db8:1:2:ffff::9", now) {
		t.Fatal("another address of the same network counts as a new caller")
	}
	if !limiter.Allow("2001:db8:1:3::1", now) {
		t.Fatal("another network is stopped too")
	}
}
