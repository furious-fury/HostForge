package main

import (
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/furious-fury/HostForge/internal/notify"
)

type fakeWebhooks struct {
	status int
	bodies []string
}

func (f *fakeWebhooks) RoundTrip(r *http.Request) (*http.Response, error) {
	if f.status == 0 {
		return nil, errors.New("no network")
	}
	body, _ := io.ReadAll(r.Body)
	f.bodies = append(f.bodies, string(body))
	return &http.Response{StatusCode: f.status, Body: http.NoBody}, nil
}

func TestNotificationChannels(t *testing.T) {
	s := newAPITestServer(t)
	webhooks := &fakeWebhooks{status: http.StatusNotFound}
	s.notifier = notify.New(s.log, s.store, s.envSealer, notify.NewSender(webhooks), s.dashboardURL)
	const path, secret = "/api/settings/notifications", "not-a-real-one"
	call := func(method, path, body string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		s.handleSettingsRoutes(recorder, httptest.NewRequest(method, path, strings.NewReader(body)))
		if strings.Contains(recorder.Body.String(), secret) {
			t.Fatalf("the answer holds a secret: %s", recorder.Body)
		}
		return recorder
	}
	channel := `{"kind":"discord","settings":{"webhook":" https://discord.com/` + `api/webhooks/123/` + secret + ` "},"name":"ops","messages":["deploy_failed","disk_low"]}`

	assertAPIError(t, call(http.MethodPost, path, `{"kind":"slack","settings":{"webhook":"https://example.com/hook"},"name":"ops","messages":[]}`), http.StatusBadRequest, "invalid_webhook_address")
	assertAPIError(t, call(http.MethodPost, path, `{"kind":"slack","name":"ops","messages":[]}`), http.StatusBadRequest, "invalid_webhook_address")
	assertAPIError(t, call(http.MethodPost, path, strings.Replace(channel, "disk_low", "deploy_failed", 1)), http.StatusBadRequest, "invalid_notification_channel")
	// A channel that got no first message is not saved.
	assertAPIError(t, call(http.MethodPost, path, channel), http.StatusBadGateway, notify.ErrWebhookGone)
	if body := call(http.MethodGet, path, "").Body.String(); !strings.Contains(body, `"channels":[]`) {
		t.Fatalf("channels=%s", body)
	}

	webhooks.status = http.StatusNoContent
	if recorder := call(http.MethodPost, path, channel); recorder.Code != http.StatusCreated || len(webhooks.bodies) != 2 {
		t.Fatalf("code=%d body=%s sent=%d", recorder.Code, recorder.Body, len(webhooks.bodies))
	}
	assertAPIError(t, call(http.MethodPost, path, channel), http.StatusConflict, "channel_already_added")
	channels, err := s.store.ListNotificationChannels(t.Context())
	if err != nil || len(channels) != 1 || channels[0].Kind != notify.Discord || strings.Contains(string(channels[0].SettingsCT), secret) {
		t.Fatalf("channels=%+v err=%v", channels, err)
	}
	one := path + "/" + channels[0].ID

	webhooks.status = 0
	assertAPIError(t, call(http.MethodPost, one+"/test", ""), http.StatusBadGateway, notify.ErrUnreachable)
	if body := call(http.MethodGet, path, "").Body.String(); !strings.Contains(body, `"last_error":"service_unreachable"`) {
		t.Fatalf("channels=%s", body)
	}
	if recorder := call(http.MethodPatch, one, `{"name":"team","messages":["deploy_worked"]}`); recorder.Code != http.StatusOK {
		t.Fatalf("code=%d body=%s", recorder.Code, recorder.Body)
	}
	if body := call(http.MethodGet, path, "").Body.String(); !strings.Contains(body, `"name":"team","messages":["deploy_worked"]`) {
		t.Fatalf("channels=%s", body)
	}
	if recorder := call(http.MethodDelete, one, ""); recorder.Code != http.StatusOK {
		t.Fatalf("code=%d body=%s", recorder.Code, recorder.Body)
	}
	assertAPIError(t, call(http.MethodPost, one+"/test", ""), http.StatusNotFound, "notification_channel_not_found")
	assertAPIError(t, call(http.MethodGet, one+"/other", ""), http.StatusNotFound, "route_not_found")
}

func TestNotificationSettingsCanChange(t *testing.T) {
	s := newAPITestServer(t)
	webhooks := &fakeWebhooks{status: http.StatusOK}
	s.notifier = notify.New(s.log, s.store, s.envSealer, notify.NewSender(webhooks), s.dashboardURL)
	const path = "/api/settings/notifications"
	call := func(method, path, body string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		s.handleSettingsRoutes(recorder, httptest.NewRequest(method, path, strings.NewReader(body)))
		if strings.Contains(recorder.Body.String(), "123:abc") {
			t.Fatalf("the answer holds the token: %s", recorder.Body)
		}
		return recorder
	}
	if recorder := call(http.MethodPost, path, `{"kind":"telegram","name":"me","messages":[],"settings":{"bot_token":"123:abc","chat_id":"7"}}`); recorder.Code != http.StatusCreated {
		t.Fatalf("code=%d body=%s", recorder.Code, recorder.Body)
	}
	channels, err := s.store.ListNotificationChannels(t.Context())
	if err != nil || len(channels) != 1 {
		t.Fatalf("channels=%+v err=%v", channels, err)
	}
	saved := func() notify.Settings {
		channel, err := s.store.GetNotificationChannel(t.Context(), channels[0].ID)
		if err != nil {
			t.Fatal(err)
		}
		settings, err := notify.OpenSettings(s.envSealer, channel.SettingsCT)
		if err != nil {
			t.Fatal(err)
		}
		return settings
	}
	change := `{"name":"me","messages":[],"settings":{"chat_id":"8"}}`

	// Settings that do not work change nothing.
	webhooks.status = http.StatusBadRequest
	assertAPIError(t, call(http.MethodPatch, path+"/"+channels[0].ID, change), http.StatusBadGateway, notify.ErrTelegramChat)
	if got := saved(); got.ChatID != "7" {
		t.Fatalf("saved=%+v", got)
	}
	webhooks.status = http.StatusOK
	if recorder := call(http.MethodPatch, path+"/"+channels[0].ID, change); recorder.Code != http.StatusOK {
		t.Fatalf("code=%d body=%s", recorder.Code, recorder.Body)
	}
	if got := saved(); got != (notify.Settings{BotToken: "123:abc", ChatID: "8"}) {
		t.Fatalf("saved=%+v", got)
	}
	if body := call(http.MethodGet, path, "").Body.String(); !strings.Contains(body, `"settings":{"chat_id":"8"}`) {
		t.Fatalf("channels=%s", body)
	}
}
