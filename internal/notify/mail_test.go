package notify

import (
	"bufio"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"io"
	"mime"
	"mime/quotedprintable"
	"net"
	"net/http/httptest"
	"net/mail"
	"strings"
	"testing"
)

// mailServer is a small mail server with one user, "me" with password "pw".
type mailServer struct {
	port   int
	secure bool
	config *tls.Config
	// got has the receivers and the email of the last connection.
	receivers []string
	email     string
	done      chan struct{}
}

func newMailServer(t *testing.T, secure bool) (*mailServer, mailer) {
	t.Helper()
	// Only for its certificate, which is for 127.0.0.1.
	web := httptest.NewTLSServer(nil)
	t.Cleanup(web.Close)
	roots := x509.NewCertPool()
	roots.AddCert(web.Certificate())
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	server := &mailServer{port: listener.Addr().(*net.TCPAddr).Port, secure: secure, config: &tls.Config{Certificates: web.TLS.Certificates}, done: make(chan struct{}, 10)}
	go func() {
		for {
			connection, err := listener.Accept()
			if err != nil {
				return
			}
			server.serve(connection)
			server.done <- struct{}{}
		}
	}()
	return server, mailer{tls: &tls.Config{RootCAs: roots}}
}

func (s *mailServer) serve(connection net.Conn) {
	defer func() { _ = connection.Close() }()
	reader := bufio.NewReader(connection)
	say := func(line string) { _, _ = io.WriteString(connection, line+"\r\n") }
	say("220 ready")
	encrypted := false
	for {
		line, err := reader.ReadString('\n')
		if err != nil {
			return
		}
		line = strings.TrimSpace(line)
		switch command, rest, _ := strings.Cut(line, " "); command {
		case "EHLO":
			if s.secure && !encrypted {
				say("250-hello")
				say("250 STARTTLS")
			} else {
				say("250-hello")
				say("250 AUTH PLAIN")
			}
		case "STARTTLS":
			say("220 go")
			connection = tls.Server(connection, s.config)
			reader, encrypted = bufio.NewReader(connection), true
		case "AUTH":
			if rest == "PLAIN "+base64.StdEncoding.EncodeToString([]byte("\x00me\x00pw")) {
				say("235 welcome")
			} else {
				say("535 wrong password")
			}
		case "MAIL":
			say("250 ok")
		case "RCPT":
			if strings.Contains(rest, "nobody@") {
				say("550 no such user")
				continue
			}
			s.receivers = append(s.receivers, rest)
			say("250 ok")
		case "DATA":
			say("354 go on")
			var email strings.Builder
			for {
				line, err := reader.ReadString('\n')
				if err != nil || line == ".\r\n" {
					break
				}
				email.WriteString(line)
			}
			s.email = email.String()
			say("250 saved")
		case "QUIT":
			say("221 bye")
			return
		default:
			say("250 ok")
		}
	}
}

func TestEmailArrivesOverTLS(t *testing.T) {
	server, mailer := newMailServer(t, true)
	to := Settings{Host: "127.0.0.1", Port: server.port, Username: "me", Password: "pw", From: "HostForge <forge@example.com>", To: "me@example.com, You <you@example.com>"}
	message := Message{Title: "Deploy failed: Café\r\nBcc: evil@example.com", Text: "The build stopped.\nCommit abcdef1: Add the cart", Link: "https://forge.example.com/health?a=1"}
	if err := mailer.send(t.Context(), to, message); err != nil {
		t.Fatal(err)
	}
	<-server.done
	if strings.Join(server.receivers, " ") != "TO:<me@example.com> TO:<you@example.com>" {
		t.Errorf("receivers=%q", server.receivers)
	}
	email, err := mail.ReadMessage(strings.NewReader(server.email))
	if err != nil {
		t.Fatal(err)
	}
	subject, err := new(mime.WordDecoder).DecodeHeader(email.Header.Get("Subject"))
	if err != nil || subject != message.Title || email.Header.Get("Bcc") != "" {
		t.Errorf("subject=%q bcc=%q err=%v", subject, email.Header.Get("Bcc"), err)
	}
	if got := email.Header.Get("From"); got != `"HostForge" <forge@example.com>` {
		t.Errorf("from=%q", got)
	}
	body, err := io.ReadAll(quotedprintable.NewReader(email.Body))
	if err != nil || !strings.HasSuffix(string(body), "\r\n\r\nThe build stopped.\r\nCommit abcdef1: Add the cart\r\n\r\nhttps://forge.example.com/health?a=1\r\n") {
		t.Errorf("body=%q err=%v", body, err)
	}
}

func TestEmailSaysWhyItDoesNotArrive(t *testing.T) {
	safe, trusted := newMailServer(t, true)
	open, _ := newMailServer(t, false)
	good := Settings{Host: "127.0.0.1", Port: safe.port, Username: "me", Password: "pw", From: "forge@example.com", To: "me@example.com"}
	for name, test := range map[string]struct {
		mailer mailer
		change func(*Settings)
		want   string
	}{
		"wrong password":       {trusted, func(s *Settings) { s.Password = "no" }, ErrMailSignIn},
		"unknown receiver":     {trusted, func(s *Settings) { s.To = "nobody@example.com" }, ErrRefused},
		"unknown certificate":  {mailer{}, func(*Settings) {}, ErrMailInsecure},
		"password in the open": {trusted, func(s *Settings) { s.Port = open.port }, ErrMailInsecure},
		"nobody there":         {trusted, func(s *Settings) { s.Port = 1 }, ErrUnreachable},
	} {
		settings := good
		test.change(&settings)
		if err := test.mailer.send(t.Context(), settings, Message{Title: "Hi"}); errorCode(err) != test.want {
			t.Errorf("%s: err=%v, want %s", name, err, test.want)
		}
	}
	// A relay on the same machine often needs no password.
	settings := good
	settings.Port, settings.Username, settings.Password = open.port, "", ""
	if err := trusted.send(t.Context(), settings, Message{Title: "Hi"}); err != nil {
		t.Errorf("without a password: %v", err)
	}
}
