package notify

import (
	"encoding/json"
	"errors"
	"net/mail"
	"net/url"
	"regexp"
	"strings"

	"github.com/furious-fury/HostForge/internal/crypto/envcrypt"
)

// The services that a channel can use.
const (
	Slack    = "slack"
	Discord  = "discord"
	Telegram = "telegram"
	Email    = "email"
)

// Settings is where a channel sends its messages, and what it needs for that.
// Each service uses its own part.
type Settings struct {
	// Webhook is for Slack and Discord. The address lets anyone post, so it is
	// a secret.
	Webhook string `json:"webhook,omitempty"`

	BotToken string `json:"bot_token,omitempty"`
	ChatID   string `json:"chat_id,omitempty"`

	Host     string `json:"host,omitempty"`
	Port     int    `json:"port,omitempty"`
	Username string `json:"username,omitempty"`
	Password string `json:"password,omitempty"`
	From     string `json:"from,omitempty"`
	// To is one address, or more with a comma between them.
	To string `json:"to,omitempty"`
}

// The settings that cannot work. The dashboard has the words for each one.
const (
	ErrInvalidKind     = "invalid_notification_channel"
	ErrInvalidWebhook  = "invalid_webhook_address"
	ErrInvalidBotToken = "invalid_bot_token"
	ErrInvalidChatID   = "invalid_chat_id"
	ErrInvalidMail     = "invalid_mail_settings"
)

var (
	botToken = regexp.MustCompile(`^[0-9]+:[A-Za-z0-9_-]+$`)
	chatID   = regexp.MustCompile(`^(-?[0-9]+|@[A-Za-z0-9_]+)$`)
	mailHost = regexp.MustCompile(`^[A-Za-z0-9.-]+$`)
)

// For returns only the part that a service uses, or one of the errors above.
func (s Settings) For(kind string) (Settings, error) {
	s = Settings{
		Webhook: strings.TrimSpace(s.Webhook), BotToken: strings.TrimSpace(s.BotToken), ChatID: strings.TrimSpace(s.ChatID),
		Host: strings.TrimSpace(s.Host), Port: s.Port, Username: strings.TrimSpace(s.Username), Password: s.Password,
		From: strings.TrimSpace(s.From), To: strings.TrimSpace(s.To),
	}
	switch kind {
	case Slack, Discord:
		if webhookOf(s.Webhook) != kind {
			return s, errors.New(ErrInvalidWebhook)
		}
		return Settings{Webhook: s.Webhook}, nil
	case Telegram:
		if !botToken.MatchString(s.BotToken) {
			return s, errors.New(ErrInvalidBotToken)
		}
		if !chatID.MatchString(s.ChatID) {
			return s, errors.New(ErrInvalidChatID)
		}
		return Settings{BotToken: s.BotToken, ChatID: s.ChatID}, nil
	case Email:
		_, fromErr := mail.ParseAddress(s.From)
		_, toErr := mail.ParseAddressList(s.To)
		if !mailHost.MatchString(s.Host) || s.Port < 1 || s.Port > 65535 || fromErr != nil || toErr != nil || (s.Username == "") != (s.Password == "") {
			return s, errors.New(ErrInvalidMail)
		}
		return Settings{Host: s.Host, Port: s.Port, Username: s.Username, Password: s.Password, From: s.From, To: s.To}, nil
	}
	return s, errors.New(ErrInvalidKind)
}

// Public is what the dashboard may show.
func (s Settings) Public() Settings {
	s.Webhook, s.BotToken, s.Password = "", "", ""
	return s
}

// KeepSecrets fills the secrets that are empty with the saved ones. A password
// goes only to the mail server that it was saved for.
func (s Settings) KeepSecrets(saved Settings) Settings {
	if s.Webhook == "" {
		s.Webhook = saved.Webhook
	}
	if s.BotToken == "" {
		s.BotToken = saved.BotToken
	}
	if s.Password == "" && s.Username != "" && s.Host == saved.Host {
		s.Password = saved.Password
	}
	return s
}

// Seal encrypts all of it, because a chat or an email address is private too.
func (s Settings) Seal(sealer *envcrypt.Sealer) ([]byte, error) {
	encoded, err := json.Marshal(s)
	if err != nil {
		return nil, err
	}
	return sealer.Seal(encoded)
}

// OpenSettings returns ErrUnreadable when the encryption key changed.
func OpenSettings(sealer *envcrypt.Sealer, sealed []byte) (Settings, error) {
	var settings Settings
	encoded, err := sealer.Open(sealed)
	if err != nil || json.Unmarshal(encoded, &settings) != nil {
		return Settings{}, errors.New(ErrUnreadable)
	}
	return settings, nil
}

// webhookOf returns the service that a webhook address belongs to, or nothing.
// It knows only the real ones, so HostForge never calls another address.
func webhookOf(address string) string {
	parsed, err := url.Parse(address)
	if err != nil || parsed.Scheme != "https" || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return ""
	}
	parts := strings.Split(strings.Trim(parsed.Path, "/"), "/")
	if len(parts) != 4 || parts[2] == "" || parts[3] == "" {
		return ""
	}
	switch strings.ToLower(parsed.Host) {
	case "hooks.slack.com":
		if parts[0] == "services" && parts[1] != "" {
			return Slack
		}
	case "discord.com", "discordapp.com", "canary.discord.com", "ptb.discord.com":
		if parts[0] == "api" && parts[1] == "webhooks" {
			return Discord
		}
	}
	return ""
}
