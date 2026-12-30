// Package notify tells the operator in Slack, Discord, Telegram or by email
// when something needs them. It reads the events that HostForge saves anyway,
// so a deploy or a backup never waits for a message.
package notify

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// Message is what a channel shows. Link is a full address, or empty.
type Message struct {
	Title string
	Text  string
	Link  string
	// Good says that something works. Everything else is a problem.
	Good bool
}

// Why a message did not arrive. The dashboard has the words for each one. None
// of them holds an address, a token or a password.
const (
	// ErrWebhookGone means that Slack or Discord does not know the address any more.
	ErrWebhookGone = "webhook_gone"
	// ErrTelegramToken means that Telegram does not know the bot.
	ErrTelegramToken = "telegram_token_wrong"
	// ErrTelegramChat means that the bot cannot write in the chat.
	ErrTelegramChat = "telegram_chat_wrong"
	// ErrMailSignIn means that the mail server refused the username or password.
	ErrMailSignIn = "mail_sign_in_failed"
	// ErrMailInsecure means that the mail server has no connection that is safe
	// for a password.
	ErrMailInsecure = "mail_server_insecure"
	// ErrRefused means that the service answered, but did not take the message.
	ErrRefused = "message_refused"
	// ErrUnreachable means that no useful answer came. Trying again can help.
	ErrUnreachable = "service_unreachable"
	// ErrUnreadable means that the encryption key of the server changed.
	ErrUnreadable = "channel_unreadable"
)

// answerTime is how long a service has to take a message.
const answerTime = 10 * time.Second

// Sender posts messages to the services.
type Sender struct {
	client *http.Client
	mail   mailer
}

// NewSender takes another transport in tests. Nil is the normal one.
func NewSender(transport http.RoundTripper) *Sender {
	return &Sender{client: &http.Client{
		Transport: transport,
		Timeout:   answerTime,
		// The address has a secret in it, so it must not go anywhere else.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

// Send returns one of the errors above, or nil when the message arrived.
func (s *Sender) Send(ctx context.Context, kind string, to Settings, message Message) error {
	switch kind {
	case Slack:
		return s.post(ctx, to.Webhook, slackBody(message), webhookError)
	case Discord:
		return s.post(ctx, to.Webhook, discordBody(message), webhookError)
	case Telegram:
		return s.post(ctx, "https://api.telegram.org/bot"+to.BotToken+"/sendMessage", telegramBody(to.ChatID, message), telegramError)
	case Email:
		return s.mail.send(ctx, to, message)
	}
	return errors.New(ErrRefused)
}

func webhookError(status int) string {
	switch status {
	case http.StatusUnauthorized, http.StatusForbidden, http.StatusNotFound, http.StatusGone:
		return ErrWebhookGone
	}
	return ErrRefused
}

func telegramError(status int) string {
	switch status {
	case http.StatusUnauthorized, http.StatusNotFound:
		return ErrTelegramToken
	// The chat does not exist, or the bot is not in it.
	case http.StatusBadRequest, http.StatusForbidden:
		return ErrTelegramChat
	}
	return ErrRefused
}

func (s *Sender) post(ctx context.Context, address string, body any, refusal func(status int) string) error {
	encoded, err := json.Marshal(body)
	if err != nil {
		return fmt.Errorf("encode message: %w", err)
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, address, bytes.NewReader(encoded))
	if err != nil {
		return errors.New(ErrRefused)
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("User-Agent", "HostForge")
	response, err := s.client.Do(request)
	if err != nil {
		return errors.New(ErrUnreachable)
	}
	defer response.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 4096))
	switch status := response.StatusCode; {
	case status >= 200 && status < 300:
		return nil
	case status == http.StatusTooManyRequests || status >= 500:
		return errors.New(ErrUnreachable)
	default:
		return errors.New(refusal(status))
	}
}

func mark(message Message) string {
	if message.Good {
		return "🟢"
	}
	return "🔴"
}

// tagEscape keeps a name such as "<!channel>" from calling everybody in Slack,
// and from being a tag in Telegram.
var tagEscape = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")

func slackBody(message Message) any {
	text := mark(message) + " *" + tagEscape.Replace(message.Title) + "*"
	if message.Text != "" {
		text += "\n" + tagEscape.Replace(message.Text)
	}
	if message.Link != "" {
		text += "\n<" + message.Link + "|Open in HostForge>"
	}
	return map[string]any{"text": text, "unfurl_links": false}
}

// discordEscape shows a name as it is, such as "my_app_name".
var discordEscape = strings.NewReplacer(`\`, `\\`, "*", `\*`, "_", `\_`, "`", "\\`", "~", `\~`, "|", `\|`, "[", `\[`, "<", `\<`)

func discordBody(message Message) any {
	color := 0xE5484D
	if message.Good {
		color = 0x30A46C
	}
	embed := map[string]any{"title": discordEscape.Replace(message.Title), "description": discordEscape.Replace(message.Text), "color": color}
	if message.Link != "" {
		embed["url"] = message.Link
	}
	return map[string]any{"username": "HostForge", "embeds": []any{embed}, "allowed_mentions": map[string]any{"parse": []string{}}}
}

func telegramBody(chatID string, message Message) any {
	text := mark(message) + " <b>" + tagEscape.Replace(message.Title) + "</b>"
	if message.Text != "" {
		text += "\n" + tagEscape.Replace(message.Text)
	}
	if message.Link != "" {
		text += "\n<a href=\"" + message.Link + "\">Open in HostForge</a>"
	}
	return map[string]any{"chat_id": chatID, "text": text, "parse_mode": "HTML", "link_preview_options": map[string]any{"is_disabled": true}}
}
