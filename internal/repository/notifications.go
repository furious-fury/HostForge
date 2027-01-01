package repository

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"
)

// NotificationChannel is a place that gets messages, such as a Slack channel.
type NotificationChannel struct {
	ID   string `json:"id"`
	Kind string `json:"kind"`
	Name string `json:"name"`
	// SettingsCT is what the service needs, encrypted.
	SettingsCT []byte   `json:"-"`
	Messages   []string `json:"messages"`
	CreatedAt  string   `json:"created_at"`
	LastSentAt string   `json:"last_sent_at"`
	LastError  string   `json:"last_error"`
}

// QueuedNotification is a message that waits to be sent to one channel.
type QueuedNotification struct {
	ID        int64
	ChannelID string
	Title     string
	Text      string
	// Path is a page of the dashboard, without its address.
	Path string
	// Good says that something works, so it is not a problem.
	Good     bool
	Attempts int
}

const channelColumns = `id,kind,name,settings_ct,messages,created_at,last_sent_at,last_error`

func scanChannel(scanner interface{ Scan(...any) error }) (NotificationChannel, error) {
	var channel NotificationChannel
	var messages string
	err := scanner.Scan(&channel.ID, &channel.Kind, &channel.Name, &channel.SettingsCT, &messages, &channel.CreatedAt, &channel.LastSentAt, &channel.LastError)
	channel.Messages = strings.FieldsFunc(messages, func(letter rune) bool { return letter == ',' })
	return channel, err
}

func (s *Store) ListNotificationChannels(ctx context.Context) ([]NotificationChannel, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+channelColumns+` FROM notification_channels ORDER BY created_at,id`)
	if err != nil {
		return nil, fmt.Errorf("list notification channels: %w", err)
	}
	defer rows.Close()
	channels := []NotificationChannel{}
	for rows.Next() {
		channel, err := scanChannel(rows)
		if err != nil {
			return nil, fmt.Errorf("scan notification channel: %w", err)
		}
		channels = append(channels, channel)
	}
	return channels, rows.Err()
}

// GetNotificationChannel returns sql.ErrNoRows when there is no such channel.
func (s *Store) GetNotificationChannel(ctx context.Context, id string) (NotificationChannel, error) {
	return scanChannel(s.db.QueryRowContext(ctx, `SELECT `+channelColumns+` FROM notification_channels WHERE id=?`, id))
}

// CreateNotificationChannel saves a channel that just got its first message.
func (s *Store) CreateNotificationChannel(ctx context.Context, channel NotificationChannel) (NotificationChannel, error) {
	channel.ID, channel.CreatedAt = newID(), stamp(time.Now())
	channel.LastSentAt = channel.CreatedAt
	if _, err := s.db.ExecContext(ctx, `INSERT INTO notification_channels(id,kind,name,settings_ct,messages,created_at,last_sent_at) VALUES(?,?,?,?,?,?,?)`,
		channel.ID, channel.Kind, channel.Name, channel.SettingsCT, strings.Join(channel.Messages, ","), channel.CreatedAt, channel.LastSentAt); err != nil {
		return channel, fmt.Errorf("create notification channel: %w", err)
	}
	return channel, nil
}

// UpdateNotificationChannel saves the name and the kinds of messages.
func (s *Store) UpdateNotificationChannel(ctx context.Context, id, name string, messages []string) error {
	return s.changeChannel(ctx, `UPDATE notification_channels SET name=?,messages=? WHERE id=?`, name, strings.Join(messages, ","), id)
}

// ReplaceNotificationSettings saves new settings that just worked.
func (s *Store) ReplaceNotificationSettings(ctx context.Context, id string, sealed []byte) error {
	return s.changeChannel(ctx, `UPDATE notification_channels SET settings_ct=?,last_sent_at=?,last_error='' WHERE id=?`, sealed, stamp(time.Now()), id)
}

// DeleteNotificationChannel also drops the messages that wait for it.
func (s *Store) DeleteNotificationChannel(ctx context.Context, id string) error {
	return s.changeChannel(ctx, `DELETE FROM notification_channels WHERE id=?`, id)
}

func (s *Store) changeChannel(ctx context.Context, query string, args ...any) error {
	result, err := s.db.ExecContext(ctx, query, args...)
	if err != nil {
		return fmt.Errorf("change notification channel: %w", err)
	}
	if count, _ := result.RowsAffected(); count == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// NewNotificationEvents returns the events that nobody looked at for messages
// yet, oldest first.
func (s *Store) NewNotificationEvents(ctx context.Context) ([]ListedPlatformEvent, error) {
	return s.queryListedEvents(ctx, listedEventSelect+` WHERE e.id>(SELECT last_event_id FROM notification_state WHERE id=1) ORDER BY e.id LIMIT 100`)
}

// QueueNotifications saves the messages about the events up to lastEventID. Both
// happen together, so no event is lost or used twice. The messages are due at now.
func (s *Store) QueueNotifications(ctx context.Context, now time.Time, lastEventID int64, messages []QueuedNotification) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	due := stamp(now)
	for _, message := range messages {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO notification_queue(channel_id,title,text,path,good,next_try_at,created_at)
			SELECT id,?,?,?,?,?,? FROM notification_channels WHERE id=?`,
			message.Title, message.Text, message.Path, message.Good, due, due, message.ChannelID); err != nil {
			return fmt.Errorf("queue notification: %w", err)
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE notification_state SET last_event_id=? WHERE id=1`, lastEventID); err != nil {
		return fmt.Errorf("save notification state: %w", err)
	}
	return tx.Commit()
}

// DueNotifications returns the messages to send now, oldest first.
func (s *Store) DueNotifications(ctx context.Context, now time.Time) ([]QueuedNotification, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,channel_id,title,text,path,good,attempts FROM notification_queue WHERE next_try_at<=? ORDER BY id LIMIT 20`, stamp(now))
	if err != nil {
		return nil, fmt.Errorf("list due notifications: %w", err)
	}
	defer rows.Close()
	var messages []QueuedNotification
	for rows.Next() {
		var message QueuedNotification
		if err := rows.Scan(&message.ID, &message.ChannelID, &message.Title, &message.Text, &message.Path, &message.Good, &message.Attempts); err != nil {
			return nil, fmt.Errorf("scan notification: %w", err)
		}
		messages = append(messages, message)
	}
	return messages, rows.Err()
}

// RetryNotification keeps a message that did not arrive for a later try.
func (s *Store) RetryNotification(ctx context.Context, message QueuedNotification, reason string, next time.Time) error {
	if _, err := s.db.ExecContext(ctx, `UPDATE notification_queue SET attempts=attempts+1,next_try_at=? WHERE id=?`, stamp(next), message.ID); err != nil {
		return fmt.Errorf("retry notification: %w", err)
	}
	return s.RecordNotificationResult(ctx, message.ChannelID, reason, time.Now())
}

// FinishNotification removes a message that arrived, or never will. The reason
// is empty when it arrived.
func (s *Store) FinishNotification(ctx context.Context, message QueuedNotification, reason string, now time.Time) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM notification_queue WHERE id=?`, message.ID); err != nil {
		return fmt.Errorf("finish notification: %w", err)
	}
	return s.RecordNotificationResult(ctx, message.ChannelID, reason, now)
}

// RecordNotificationResult saves how the last message to a channel went.
func (s *Store) RecordNotificationResult(ctx context.Context, channelID, reason string, now time.Time) error {
	query, args := `UPDATE notification_channels SET last_error=? WHERE id=?`, []any{reason, channelID}
	if reason == "" {
		query, args = `UPDATE notification_channels SET last_error='',last_sent_at=? WHERE id=?`, []any{stamp(now), channelID}
	}
	if _, err := s.db.ExecContext(ctx, query, args...); err != nil {
		return fmt.Errorf("save notification result: %w", err)
	}
	return nil
}
