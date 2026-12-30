package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/services"
)

func TestServerSettingsStartWithTheConfigFileAndCanChange(t *testing.T) {
	s := newAPITestServer(t)
	s.cfg = &config.Config{
		APIToken: "correct-token", SessionSecret: "0123456789abcdef", SessionCookieName: "hf_session", SessionTTLMinutes: 720,
		AppContainerMemoryLimitBytes: 512 << 20, AppContainerCPULimitMillis: 1000, DeployConcurrency: 2, ImageRetentionPerBinding: 3, ImageGCIntervalSeconds: 3600,
	}
	s.loginLimiter = newFixedWindowLimiter(5, time.Minute)
	call := func(method, body string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		s.handleSettingsRoutes(recorder, httptest.NewRequest(method, "/api/settings", strings.NewReader(body)))
		return recorder
	}

	if recorder := call(http.MethodPatch, `{"app_memory_bytes":1073741824,"session_ttl_minutes":1440,"cleanup_hours":24,"build_log_days":0}`); recorder.Code != http.StatusOK {
		t.Fatalf("code=%d body=%s", recorder.Code, recorder.Body)
	}
	// A value that nobody changed still follows the config file.
	s.cfg.DeployConcurrency = 4
	want := repository.ServerSettings{AppMemoryBytes: 1 << 30, AppCPUMillis: 1000, DeployConcurrency: 4, SessionTTLMinutes: 1440, CleanupHours: 24, ImagesKept: 3, BuildLogDays: 0, BuildCacheBytes: 20 << 30, AppLogBytes: 100 << 20}
	if got, err := services.ServerSettings(t.Context(), s.store, s.cfg); err != nil || got != want {
		t.Fatalf("settings=%+v err=%v, want %+v", got, err, want)
	}
	var body struct{ Server repository.ServerSettings }
	if err := json.Unmarshal(call(http.MethodGet, "").Body.Bytes(), &body); err != nil || body.Server != want {
		t.Fatalf("GET server=%+v err=%v", body.Server, err)
	}

	login := httptest.NewRequest(http.MethodPost, "/auth/session", nil)
	login.Header.Set("Authorization", "Bearer correct-token")
	recorder := httptest.NewRecorder()
	s.handleSessionCreate(recorder, login)
	if cookies := recorder.Result().Cookies(); len(cookies) != 1 || cookies[0].MaxAge != 24*60*60 {
		t.Fatalf("a new sign-in must last for the saved time, cookies=%v", cookies)
	}

	// 0 is a real value, not "unchanged": it removes the limit.
	if recorder := call(http.MethodPatch, `{"app_memory_bytes":0}`); recorder.Code != http.StatusOK || !strings.Contains(recorder.Body.String(), `"app_memory_bytes":0`) {
		t.Fatalf("code=%d body=%s", recorder.Code, recorder.Body)
	}
}

func TestServerSettingsRefuseValuesThatCannotWork(t *testing.T) {
	s := newAPITestServer(t)
	for body, field := range map[string]string{
		`{"app_memory_bytes":1048576}`:   "app_memory_bytes",
		`{"app_cpu_millis":50}`:          "app_cpu_millis",
		`{"app_cpu_millis":100000000}`:   "app_cpu_millis",
		`{"deploy_concurrency":0}`:       "deploy_concurrency",
		`{"deploy_concurrency":9}`:       "deploy_concurrency",
		`{"session_ttl_minutes":0}`:      "session_ttl_minutes",
		`{"session_ttl_minutes":999999}`: "session_ttl_minutes",
		`{"cleanup_hours":-1}`:           "cleanup_hours",
		`{"images_kept":0}`:              "images_kept",
		`{"build_log_days":-1}`:          "build_log_days",
		`{"build_cache_bytes":0}`:        "build_cache_bytes",
		`{"app_log_bytes":1000}`:         "app_log_bytes",
	} {
		recorder := httptest.NewRecorder()
		s.handleSettingsRoutes(recorder, httptest.NewRequest(http.MethodPatch, "/api/settings", strings.NewReader(body)))
		assertAPIError(t, recorder, http.StatusUnprocessableEntity, "invalid_server_settings")
		if !strings.Contains(recorder.Body.String(), `"`+field+`"`) {
			t.Errorf("%s: body=%s", body, recorder.Body)
		}
	}
	if got, err := s.store.GetServerSettings(t.Context(), repository.ServerSettings{}); err != nil || got != (repository.ServerSettings{}) {
		t.Fatalf("a refused change was saved: %+v err=%v", got, err)
	}
}
