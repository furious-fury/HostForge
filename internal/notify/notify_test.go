package notify

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/crypto/envcrypt"
	"github.com/furious-fury/HostForge/internal/database"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/services"
)

// The addresses are split so that no scanner takes them for real ones.
const (
	slackAddress   = "https://hooks.slack.com/" + "services/T000/B000/not-a-real-one"
	discordAddress = "https://discord.com/" + "api/webhooks/123/not-a-real-one"
)

func TestSettingsAcceptOnlyWhatCanWork(t *testing.T) {
	mail := Settings{Host: "smtp.example.com", Port: 587, Username: "me", Password: "pw", From: "HostForge <forge@example.com>", To: "me@example.com, you@example.com"}
	mailWith := func(change func(*Settings)) Settings { changed := mail; change(&changed); return changed }
	for _, test := range []struct {
		kind string
		in   Settings
		want string
	}{
		{Slack, Settings{Webhook: " " + slackAddress + " "}, ""},
		{Discord, Settings{Webhook: discordAddress}, ""},
		{Discord, Settings{Webhook: "https://discordapp.com/api/webhooks/1/a"}, ""},
		{Discord, Settings{Webhook: slackAddress}, ErrInvalidWebhook},
		{Slack, Settings{Webhook: "http://hooks.slack.com/services/a/b/c"}, ErrInvalidWebhook},
		{Slack, Settings{Webhook: "https://hooks.slack.com/services/a/b"}, ErrInvalidWebhook},
		{Slack, Settings{Webhook: "https://hooks.slack.com.evil.com/services/a/b/c"}, ErrInvalidWebhook},
		{Discord, Settings{Webhook: "https://evil.com@discord.com/api/webhooks/1/a"}, ErrInvalidWebhook},
		{Discord, Settings{Webhook: "https://discord.com:8443/api/webhooks/1/a"}, ErrInvalidWebhook},
		{Discord, Settings{Webhook: "https://169.254.169.254/api/webhooks/1/a"}, ErrInvalidWebhook},
		{Telegram, Settings{BotToken: "123:abc_D-e", ChatID: "-100123"}, ""},
		{Telegram, Settings{BotToken: "123:abc", ChatID: "@my_channel"}, ""},
		{Telegram, Settings{BotToken: "123:abc/../x", ChatID: "1"}, ErrInvalidBotToken},
		{Telegram, Settings{BotToken: "123:abc", ChatID: "my channel"}, ErrInvalidChatID},
		{Email, mail, ""},
		{Email, mailWith(func(s *Settings) { s.Username, s.Password = "", "" }), ""},
		{Email, mailWith(func(s *Settings) { s.Password = "" }), ErrInvalidMail},
		{Email, mailWith(func(s *Settings) { s.Host = "smtp.example.com:25" }), ErrInvalidMail},
		{Email, mailWith(func(s *Settings) { s.Port = 0 }), ErrInvalidMail},
		{Email, mailWith(func(s *Settings) { s.To = "nobody" }), ErrInvalidMail},
		{"pager", Settings{Webhook: slackAddress}, ErrInvalidKind},
	} {
		_, err := test.in.For(test.kind)
		if got := errorCode(err); got != test.want {
			t.Errorf("%s %+v: %q, want %q", test.kind, test.in, got, test.want)
		}
	}
	// A leftover from another form is not saved.
	if got, _ := (Settings{Webhook: slackAddress, Password: "pw"}).For(Slack); got != (Settings{Webhook: slackAddress}) {
		t.Errorf("saved %+v", got)
	}
}

func TestASavedPasswordGoesOnlyToItsOwnServer(t *testing.T) {
	saved := Settings{Host: "smtp.example.com", Username: "me", Password: "pw", BotToken: "1:a"}
	if got := (Settings{Host: "smtp.example.com", Username: "you"}).KeepSecrets(saved); got.Password != "pw" || got.BotToken != "1:a" {
		t.Errorf("lost a secret: %+v", got)
	}
	if got := (Settings{Host: "smtp.evil.com", Username: "me"}).KeepSecrets(saved); got.Password != "" {
		t.Errorf("sent the password to another server")
	}
}

func errorCode(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func answer(status int) *http.Response {
	return &http.Response{StatusCode: status, Header: http.Header{"Location": {"https://evil.com"}}, Body: io.NopCloser(strings.NewReader("no_service"))}
}

func TestSendNeverShowsASecretAndDoesNotFollow(t *testing.T) {
	refused := func(status int) func() (*http.Response, error) {
		return func() (*http.Response, error) { return answer(status), nil }
	}
	for _, test := range []struct {
		kind  string
		reply func() (*http.Response, error)
		want  string
	}{
		{Slack, refused(200), ""},
		{Slack, refused(404), ErrWebhookGone},
		{Slack, refused(302), ErrRefused},
		{Slack, refused(503), ErrUnreachable},
		{Slack, func() (*http.Response, error) { return nil, errors.New("dial " + slackAddress) }, ErrUnreachable},
		{Telegram, refused(200), ""},
		{Telegram, refused(401), ErrTelegramToken},
		{Telegram, refused(400), ErrTelegramChat},
		{Telegram, refused(429), ErrUnreachable},
	} {
		calls := []string{}
		sender := NewSender(roundTrip(func(r *http.Request) (*http.Response, error) {
			calls = append(calls, r.URL.String())
			return test.reply()
		}))
		err := sender.Send(t.Context(), test.kind, Settings{Webhook: slackAddress, BotToken: "123:abc", ChatID: "7"}, Message{Title: "Hi"})
		address := map[string]string{Slack: slackAddress, Telegram: "https://api.telegram.org/bot123:abc/sendMessage"}[test.kind]
		if errorCode(err) != test.want || !slices.Equal(calls, []string{address}) {
			t.Errorf("%s: err=%v calls=%q, want %q", test.kind, err, calls, test.want)
		}
	}
}

func TestMessagesCannotCallEverybody(t *testing.T) {
	message := Message{Title: "Deploy failed: <!channel> / my_app", Text: "Commit abc: @everyone & more", Link: "https://forge.example.com/health"}
	text := slackBody(message).(map[string]any)["text"].(string)
	if want := "🔴 *Deploy failed: &lt;!channel&gt; / my_app*\nCommit abc: @everyone &amp; more\n<https://forge.example.com/health|Open in HostForge>"; text != want {
		t.Errorf("slack=%q, want %q", text, want)
	}
	telegram := telegramBody("7", message).(map[string]any)["text"].(string)
	if want := "🔴 <b>Deploy failed: &lt;!channel&gt; / my_app</b>\nCommit abc: @everyone &amp; more\n<a href=\"https://forge.example.com/health\">Open in HostForge</a>"; telegram != want {
		t.Errorf("telegram=%q, want %q", telegram, want)
	}
	discord, _ := json.Marshal(discordBody(message))
	if !strings.Contains(string(discord), `"allowed_mentions":{"parse":[]}`) || !strings.Contains(string(discord), `my\\_app`) {
		t.Errorf("discord=%s", discord)
	}
}

// notifyTest is a HostForge with one app and one database, and a channel.
type notifyTest struct {
	*testing.T
	store                         *repository.Store
	notifier                      *Notifier
	project, environment, service string
	channel                       repository.NotificationChannel
	sent                          []Message
	sendErr                       error
}

func newNotifyTest(t *testing.T, messages ...string) *notifyTest {
	t.Helper()
	db, err := database.OpenSQLite(t.Context(), filepath.Join(t.TempDir(), "hf.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	sealer, err := envcrypt.NewFromBase64Key(base64.StdEncoding.EncodeToString(make([]byte, 32)))
	if err != nil {
		t.Fatal(err)
	}
	test := &notifyTest{T: t, store: repository.New(db)}
	project, err := test.store.CreateApplication(t.Context(), "Shop", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := test.store.ListApplicationEnvironments(t.Context(), project.ID)
	if err != nil {
		t.Fatal(err)
	}
	service, err := test.store.CreateService(t.Context(), repository.CreateServiceInput{ApplicationID: project.ID, Name: "api", RepoURL: "https://github.com/acme/api.git", InternalPort: 3000})
	if err != nil {
		t.Fatal(err)
	}
	test.project, test.environment, test.service = project.ID, environments[0].ID, service.ID
	test.notifier = New(slog.New(slog.NewTextHandler(io.Discard, nil)), test.store, sealer, NewSender(nil), func(context.Context) string { return "https://forge.example.com" })
	test.notifier.send = func(_ context.Context, kind string, to Settings, message Message) error {
		if kind != Slack || to.Webhook != slackAddress {
			t.Errorf("kind=%q to=%+v", kind, to)
		}
		test.sent = append(test.sent, message)
		return test.sendErr
	}
	sealed, err := Settings{Webhook: slackAddress}.Seal(sealer)
	if err != nil {
		t.Fatal(err)
	}
	if test.channel, err = test.store.CreateNotificationChannel(t.Context(), repository.NotificationChannel{Kind: Slack, Name: "ops", SettingsCT: sealed, Messages: messages}); err != nil {
		t.Fatal(err)
	}
	return test
}

func (test *notifyTest) deploy(status, reason string) string {
	test.Helper()
	deployment, err := test.store.CreateServiceDeployment(test.Context(), repository.CreateServiceDeploymentInput{ServiceID: test.service, EnvironmentID: test.environment})
	if err != nil {
		test.Fatal(err)
	}
	if err := test.store.UpdateDeploymentCommit(test.Context(), deployment.ID, "abcdef1234567890", "Add the cart"); err != nil {
		test.Fatal(err)
	}
	if err := test.store.UpdateDeploymentStatus(test.Context(), deployment.ID, status, reason); err != nil {
		test.Fatal(err)
	}
	return deployment.ID
}

func (test *notifyTest) event(eventType, status, message, detail string) {
	test.Helper()
	input := repository.PlatformEventInput{EventType: eventType, Status: status, Message: message, Detail: detail}
	if eventType != services.ServerDiskEvent {
		input.ApplicationID, input.EnvironmentID, input.ServiceID = test.project, test.environment, test.service
	}
	if err := test.store.RecordPlatformEvent(test.Context(), input); err != nil {
		test.Fatal(err)
	}
}

// work does one round, and returns what was sent.
func (test *notifyTest) work(now time.Time) []Message {
	test.Helper()
	test.sent = nil
	if err := errors.Join(test.notifier.queueNew(test.Context(), now), test.notifier.sendDue(test.Context(), now)); err != nil {
		test.Fatal(err)
	}
	return test.sent
}

func (test *notifyTest) titles() []string {
	test.Helper()
	titles := []string{}
	for _, message := range test.work(time.Now()) {
		titles = append(titles, message.Title)
	}
	return titles
}

func (test *notifyTest) saved() repository.NotificationChannel {
	test.Helper()
	channel, err := test.store.GetNotificationChannel(test.Context(), test.channel.ID)
	if err != nil {
		test.Fatal(err)
	}
	return channel
}

// The clock can reach the next second while a round saves its messages. They
// still go out in that round.
func TestANewMessageDoesNotWaitForTheNextRound(t *testing.T) {
	test := newNotifyTest(t, DeployFailed)
	test.deploy("FAILED", "health_check_failed")
	if got := test.work(time.Now().Add(-time.Second)); len(got) != 1 {
		t.Fatalf("sent=%+v, want one message", got)
	}
}

func TestAFailedDeploySendsOneMessage(t *testing.T) {
	test := newNotifyTest(t, DeployFailed)
	test.deploy("SUCCESS", "")
	test.deploy("CANCELLED", "")
	id := test.deploy("FAILED", "health_check_failed")
	want := []Message{{
		Title: "Deploy failed: Shop / api (production)",
		Text:  "The app started but did not answer on its health path.\nCommit abcdef1: Add the cart",
		Link:  "https://forge.example.com/projects/" + test.project + "/" + test.environment + "/" + test.service + "/deployments/" + id,
	}}
	if got := test.work(time.Now()); !slices.Equal(got, want) {
		t.Fatalf("sent=%+v, want %+v", got, want)
	}
	if got := test.work(time.Now()); len(got) != 0 {
		t.Fatalf("sent twice: %+v", got)
	}
}

func TestAProblemAndItsEndAreEachOneMessage(t *testing.T) {
	test := newNotifyTest(t, kinds...)
	test.event("database_operation", "success", "Database backup success", "")
	for range 3 {
		test.event("database_operation", "failed", "Database backup failed", "")
	}
	test.event("database_operation", "failed", "Database start failed", "")
	if got, want := test.titles(), []string{"Backup failed: Shop / api (production)"}; !slices.Equal(got, want) {
		t.Fatalf("sent=%q, want %q", got, want)
	}
	test.event("database_operation", "success", "Database backup success", "")
	test.event("database_operation", "success", "Database backup success", "")
	test.event(services.AppHealthEvent, "failed", "App keeps crashing", "It ran out of memory.")
	test.event(services.ServerDiskEvent, "failed", "Disk is almost full", "14.0 GB is free.")
	test.deploy("SUCCESS", "")
	if got, want := test.titles(), []string{"Backups work again: Shop / api (production)", "App keeps crashing: Shop / api (production)", "Disk is almost full", "Deployed: Shop / api (production)"}; !slices.Equal(got, want) {
		t.Fatalf("sent=%q, want %q", got, want)
	}
}

func TestAFailedFileBackupIsAMessageOfItsOwn(t *testing.T) {
	test := newNotifyTest(t, BackupFailed)
	// A database backup of the same service says nothing about its files.
	test.event("database_operation", "failed", "Database backup failed", "")
	test.work(time.Now())
	test.event(services.FileBackupEvent, "failed", services.FileBackupMessage+"failed", "")
	test.event(services.FileBackupEvent, "failed", services.FileBackupMessage+"failed", "")
	test.event(services.FileBackupEvent, "deleted", "Backup of files deleted", "")
	test.event(services.FileBackupEvent, "success", services.FileBackupMessage+"success", "")
	if got, want := test.titles(), []string{"Backup failed: Shop / api (production)", "Backups work again: Shop / api (production)"}; !slices.Equal(got, want) {
		t.Fatalf("sent=%q, want %q", got, want)
	}
}

func TestAFailedJobIsAMessage(t *testing.T) {
	test := newNotifyTest(t, JobFailed)
	test.event(services.ScheduledJobEvent, "created", "Scheduled job added", "")
	test.event(services.ScheduledJobEvent, "failed", `Scheduled job "report" failed`, "")
	test.event(services.ScheduledJobEvent, "success", `Scheduled job "report" works again`, "")
	got := test.work(time.Now())
	if len(got) != 2 || got[0].Title != `Scheduled job "report" failed: Shop / api (production)` || !strings.HasSuffix(got[0].Link, "/"+test.service+"/jobs") || !got[1].Good {
		t.Fatalf("sent=%+v", got)
	}
}

func TestAMessageThatDoesNotArriveIsTriedAgain(t *testing.T) {
	test := newNotifyTest(t, DeployFailed)
	test.deploy("FAILED", "clone_failed")
	test.sendErr = errors.New(ErrUnreachable)
	now := time.Now()
	tries := 0
	for minute := range 300 {
		tries += len(test.work(now.Add(time.Duration(minute) * time.Minute)))
	}
	if tries != 1+len(retryAfter) || test.saved().LastError != ErrUnreachable {
		t.Fatalf("tries=%d last_error=%q", tries, test.saved().LastError)
	}

	// The tries above take a while, and a message waits from the real time on.
	test.deploy("FAILED", "clone_failed")
	now = time.Now()
	test.work(now)
	test.sendErr = nil
	if got := test.work(now.Add(2 * time.Minute)); len(got) != 1 || test.saved().LastError != "" {
		t.Fatalf("sent=%+v last_error=%q", got, test.saved().LastError)
	}

	// A deleted webhook does not come back.
	test.deploy("FAILED", "clone_failed")
	test.sendErr = errors.New(ErrWebhookGone)
	now = time.Now()
	if first, second := test.work(now), test.work(now.Add(time.Hour)); len(first) != 1 || len(second) != 0 || test.saved().LastError != ErrWebhookGone {
		t.Fatalf("first=%d second=%d last_error=%q", len(first), len(second), test.saved().LastError)
	}
}

func TestANewChannelGetsNoOldNews(t *testing.T) {
	test := newNotifyTest(t, DeployFailed)
	if err := test.store.DeleteNotificationChannel(t.Context(), test.channel.ID); err != nil {
		t.Fatal(err)
	}
	test.deploy("FAILED", "clone_failed")
	test.work(time.Now())
	if _, err := test.store.CreateNotificationChannel(t.Context(), test.channel); err != nil {
		t.Fatal(err)
	}
	if got := test.work(time.Now()); len(got) != 0 {
		t.Fatalf("sent=%+v", got)
	}
}
