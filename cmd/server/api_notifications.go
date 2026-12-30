package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/furious-fury/HostForge/internal/notify"
	"github.com/furious-fury/HostForge/internal/repository"
)

const longestChannelName = 60

type notificationChannelRequest struct {
	// Kind is only read for a new channel.
	Kind     string   `json:"kind"`
	Name     string   `json:"name"`
	Messages []string `json:"messages"`
	// Settings are required for a new channel. A change without them keeps the
	// saved ones, and an empty secret keeps the saved secret.
	Settings *notify.Settings `json:"settings"`
}

// notificationChannel is a channel for the dashboard. Its settings have no
// secrets.
type notificationChannel struct {
	repository.NotificationChannel
	Settings notify.Settings `json:"settings"`
}

// dashboardURL is where the links in messages go. It is empty when the
// dashboard has no address that works from outside.
func (s *server) dashboardURL(ctx context.Context) string {
	state, err := s.store.GetOnboardingState(ctx)
	if err != nil {
		return ""
	}
	if host, _ := dashboardAddress(s.cfg, state); host != "" {
		return "https://" + host
	}
	return ""
}

// handleNotifications serves /api/settings/notifications, and rest is the part
// of the path after it: nothing, "{id}" or "{id}/test".
func (s *server) handleNotifications(w http.ResponseWriter, r *http.Request, rest string) {
	fail := func(status int, code string) {
		writeJSON(w, status, map[string]string{"status": "error", "error": code})
	}
	serverError := func(err error) {
		s.requestLog(r).Error("notification channels failed", "error", err)
		fail(http.StatusInternalServerError, "notifications_failed")
	}
	var in notificationChannelRequest
	if r.Method == http.MethodPatch || r.Method == http.MethodPost && rest == "" {
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&in); err != nil {
			fail(http.StatusBadRequest, "invalid_json")
			return
		}
		in.Name = strings.TrimSpace(in.Name)
		if in.Name == "" || utf8.RuneCountInString(in.Name) > longestChannelName || !notify.ValidMessages(in.Messages) {
			fail(http.StatusBadRequest, notify.ErrInvalidKind)
			return
		}
	}

	if rest == "" {
		switch r.Method {
		case http.MethodGet:
			channels, err := s.store.ListNotificationChannels(r.Context())
			if err != nil {
				serverError(err)
				return
			}
			listed := make([]notificationChannel, len(channels))
			for index, channel := range channels {
				// Settings that nobody can read are empty, and the next message
				// says why it does not arrive.
				settings, _ := notify.OpenSettings(s.envSealer, channel.SettingsCT)
				listed[index] = notificationChannel{channel, settings.Public()}
			}
			writeJSON(w, http.StatusOK, map[string]any{"channels": listed})
		case http.MethodPost:
			s.addNotificationChannel(w, r, in, fail, serverError)
		default:
			fail(http.StatusMethodNotAllowed, "method_not_allowed")
		}
		return
	}

	id, action, _ := strings.Cut(rest, "/")
	if action != "" && action != "test" {
		fail(http.StatusNotFound, "route_not_found")
		return
	}
	channel, err := s.store.GetNotificationChannel(r.Context(), id)
	if errors.Is(err, sql.ErrNoRows) {
		fail(http.StatusNotFound, "notification_channel_not_found")
		return
	}
	if err != nil {
		serverError(err)
		return
	}
	switch {
	case action == "test" && r.Method == http.MethodPost:
		if err := s.notifier.Test(r.Context(), channel); err != nil {
			fail(http.StatusBadGateway, err.Error())
			return
		}
	case action == "" && r.Method == http.MethodPatch:
		if in.Settings != nil {
			saved, _ := notify.OpenSettings(s.envSealer, channel.SettingsCT)
			sealed, status, code := s.tryNotificationSettings(r.Context(), channel.ID, channel.Kind, in.Settings.KeepSecrets(saved))
			if code != "" {
				fail(status, code)
				return
			}
			if err := s.store.ReplaceNotificationSettings(r.Context(), id, sealed); err != nil {
				serverError(err)
				return
			}
		}
		if err := s.store.UpdateNotificationChannel(r.Context(), id, in.Name, in.Messages); err != nil {
			serverError(err)
			return
		}
		s.recordNotificationChange(r, "Notification channel changed", in.Name)
	case action == "" && r.Method == http.MethodDelete:
		if err := s.store.DeleteNotificationChannel(r.Context(), id); err != nil {
			serverError(err)
			return
		}
		s.recordNotificationChange(r, "Notification channel removed", channel.Name)
	default:
		fail(http.StatusMethodNotAllowed, "method_not_allowed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *server) addNotificationChannel(w http.ResponseWriter, r *http.Request, in notificationChannelRequest, fail func(int, string), serverError func(error)) {
	if in.Settings == nil {
		in.Settings = &notify.Settings{}
	}
	sealed, status, code := s.tryNotificationSettings(r.Context(), "", in.Kind, *in.Settings)
	if code != "" {
		fail(status, code)
		return
	}
	channel, err := s.store.CreateNotificationChannel(r.Context(), repository.NotificationChannel{Kind: in.Kind, Name: in.Name, SettingsCT: sealed, Messages: in.Messages})
	if err != nil {
		serverError(err)
		return
	}
	s.recordNotificationChange(r, "Notification channel added", in.Name)
	writeJSON(w, http.StatusCreated, map[string]any{"channel": notificationChannel{channel, in.Settings.Public()}})
}

// tryNotificationSettings returns settings to save only when a first message
// arrives, so a mistake shows at once and not at the first failed deploy.
// Otherwise it returns the status and the code of the answer. The id is empty
// for a new channel.
func (s *server) tryNotificationSettings(ctx context.Context, id, kind string, in notify.Settings) (sealed []byte, status int, code string) {
	settings, err := in.For(kind)
	if err != nil {
		return nil, http.StatusBadRequest, err.Error()
	}
	if s.envSealer == nil {
		return nil, http.StatusServiceUnavailable, "env_encryption_key_missing"
	}
	channels, err := s.store.ListNotificationChannels(ctx)
	if err != nil {
		s.log.Error("list notification channels failed", "error", err)
		return nil, http.StatusInternalServerError, "notifications_failed"
	}
	for _, channel := range channels {
		if saved, err := notify.OpenSettings(s.envSealer, channel.SettingsCT); err == nil && channel.ID != id && saved == settings {
			return nil, http.StatusConflict, "channel_already_added"
		}
	}
	if err := s.notifier.Try(ctx, kind, settings); err != nil {
		return nil, http.StatusBadGateway, err.Error()
	}
	if sealed, err = settings.Seal(s.envSealer); err != nil {
		s.log.Error("encrypt notification settings failed", "error", err)
		return nil, http.StatusInternalServerError, "notifications_failed"
	}
	return sealed, 0, ""
}

func (s *server) recordNotificationChange(r *http.Request, message, name string) {
	if err := s.store.RecordPlatformEvent(r.Context(), repository.PlatformEventInput{EventType: "configuration", Status: "success", Actor: "operator", Message: message, Detail: name}); err != nil {
		s.requestLog(r).Warn("record notification change failed", "error", err)
	}
}
