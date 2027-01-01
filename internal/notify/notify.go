package notify

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"slices"
	"time"

	"github.com/furious-fury/HostForge/internal/crypto/envcrypt"
	"github.com/furious-fury/HostForge/internal/repository"
)

const interval = 10 * time.Second

// How long to wait before each new try. After the last one the message is
// dropped, because old news about a deploy helps nobody.
var retryAfter = []time.Duration{time.Minute, 5 * time.Minute, 30 * time.Minute, 2 * time.Hour}

// Notifier turns events into messages and sends them.
type Notifier struct {
	log    *slog.Logger
	store  *repository.Store
	sealer *envcrypt.Sealer
	send   func(ctx context.Context, kind string, to Settings, message Message) error
	// dashboard returns the address of the dashboard, or nothing when it has
	// none that works from outside.
	dashboard func(context.Context) string
}

func New(log *slog.Logger, store *repository.Store, sealer *envcrypt.Sealer, sender *Sender, dashboard func(context.Context) string) *Notifier {
	return &Notifier{log: log.With("component", "notify"), store: store, sealer: sealer, send: sender.Send, dashboard: dashboard}
}

// Start runs until ctx ends. Messages that wait are sent after the next start.
func (n *Notifier) Start(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				if err := n.queueNew(ctx, now); err != nil && ctx.Err() == nil {
					n.log.Warn("queue notifications failed", "error", err)
				}
				if err := n.sendDue(ctx, now); err != nil && ctx.Err() == nil {
					n.log.Warn("send notifications failed", "error", err)
				}
			}
		}
	}()
}

// queueNew reads the new events, and saves a message for each channel that
// wants one. The same now goes to sendDue, which then sends them at once.
func (n *Notifier) queueNew(ctx context.Context, now time.Time) error {
	events, err := n.store.NewNotificationEvents(ctx)
	if err != nil || len(events) == 0 {
		return err
	}
	channels, err := n.store.ListNotificationChannels(ctx)
	if err != nil {
		return err
	}
	var messages []repository.QueuedNotification
	for _, event := range events {
		if len(channels) == 0 || event.ApplicationDeleted {
			continue
		}
		kind, message, err := messageAbout(ctx, n.store, event)
		if errors.Is(err, sql.ErrNoRows) {
			// The service is deleted, and its deploys with it.
			continue
		}
		if err != nil {
			return err
		}
		for _, channel := range channels {
			if kind != "" && slices.Contains(channel.Messages, kind) {
				message.ChannelID = channel.ID
				messages = append(messages, message)
			}
		}
	}
	return n.store.QueueNotifications(ctx, now, events[len(events)-1].ID, messages)
}

func (n *Notifier) sendDue(ctx context.Context, now time.Time) error {
	messages, err := n.store.DueNotifications(ctx, now)
	if err != nil || len(messages) == 0 {
		return err
	}
	dashboard := n.dashboard(ctx)
	for _, message := range messages {
		channel, err := n.store.GetNotificationChannel(ctx, message.ChannelID)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return err
		}
		link := ""
		if dashboard != "" {
			link = dashboard + message.Path
		}
		sendErr := n.SendTo(ctx, channel, Message{Title: message.Title, Text: message.Text, Link: link, Good: message.Good})
		if ctx.Err() != nil {
			return ctx.Err()
		}
		// A message that arrived must not stay in the queue because the server
		// stops now.
		saveCtx := context.WithoutCancel(ctx)
		switch {
		case sendErr == nil:
			err = n.store.FinishNotification(saveCtx, message, "", now)
		case sendErr.Error() == ErrUnreachable && message.Attempts < len(retryAfter):
			err = n.store.RetryNotification(saveCtx, message, sendErr.Error(), now.Add(retryAfter[message.Attempts]))
		default:
			err = n.store.FinishNotification(saveCtx, message, sendErr.Error(), now)
		}
		if err != nil {
			return err
		}
		if sendErr != nil {
			n.log.Warn("notification did not arrive", "channel_id", channel.ID, "kind", channel.Kind, "attempt", message.Attempts+1, "reason", sendErr)
		}
	}
	return nil
}

// SendTo sends one message to a saved channel now.
func (n *Notifier) SendTo(ctx context.Context, channel repository.NotificationChannel, message Message) error {
	settings, err := OpenSettings(n.sealer, channel.SettingsCT)
	if err != nil {
		return err
	}
	return n.send(ctx, channel.Kind, settings, message)
}

// Try sends the first message with settings that are not saved yet.
func (n *Notifier) Try(ctx context.Context, kind string, to Settings) error {
	return n.send(ctx, kind, to, Message{Title: "HostForge is connected", Text: "Messages from your server arrive here.", Link: n.dashboard(ctx), Good: true})
}

// Test sends a message to a saved channel, and remembers how it went.
func (n *Notifier) Test(ctx context.Context, channel repository.NotificationChannel) error {
	err := n.SendTo(ctx, channel, Message{Title: "Test from HostForge", Text: "Messages from your server arrive here.", Link: n.dashboard(ctx), Good: true})
	reason := ""
	if err != nil {
		reason = err.Error()
	}
	return errors.Join(err, n.store.RecordNotificationResult(ctx, channel.ID, reason, time.Now()))
}
