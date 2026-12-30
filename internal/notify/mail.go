package notify

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"errors"
	"fmt"
	"mime"
	"mime/quotedprintable"
	"net"
	"net/mail"
	"net/smtp"
	"net/textproto"
	"strconv"
	"strings"
	"time"
)

// mailer sends email through the mail server of the operator.
type mailer struct {
	// tls is for the certificate of a test server.
	tls *tls.Config
}

// implicitTLSPort is the port where a mail server is encrypted from the start.
// On the others it starts in the open, and changes to TLS when asked.
const implicitTLSPort = 465

func (m mailer) send(ctx context.Context, to Settings, message Message) error {
	from, err := mail.ParseAddress(to.From)
	if err != nil {
		return errors.New(ErrRefused)
	}
	receivers, err := mail.ParseAddressList(to.To)
	if err != nil {
		return errors.New(ErrRefused)
	}
	body, err := mailBody(from, receivers, message, time.Now())
	if err != nil {
		return fmt.Errorf("write email: %w", err)
	}

	deadline := time.Now().Add(answerTime)
	dialer := net.Dialer{Deadline: deadline}
	open, err := dialer.DialContext(ctx, "tcp", net.JoinHostPort(to.Host, strconv.Itoa(to.Port)))
	if err != nil {
		return errors.New(ErrUnreachable)
	}
	defer open.Close()
	_ = open.SetDeadline(deadline)
	stop := context.AfterFunc(ctx, func() { _ = open.Close() })
	defer stop()

	config := &tls.Config{}
	if m.tls != nil {
		config = m.tls.Clone()
	}
	config.ServerName = to.Host
	connection := open
	if to.Port == implicitTLSPort {
		connection = tls.Client(open, config)
	}
	client, err := smtp.NewClient(connection, to.Host)
	if err != nil {
		return mailError(err, ErrRefused)
	}
	defer client.Close()
	if offered, _ := client.Extension("STARTTLS"); offered && to.Port != implicitTLSPort {
		if err := client.StartTLS(config); err != nil {
			return mailError(err, ErrMailInsecure)
		}
	}
	if to.Username != "" {
		if _, encrypted := client.TLSConnectionState(); !encrypted {
			return errors.New(ErrMailInsecure)
		}
		if err := client.Auth(smtp.PlainAuth("", to.Username, to.Password, to.Host)); err != nil {
			return mailError(err, ErrMailSignIn)
		}
	}
	if err := client.Mail(from.Address); err != nil {
		return mailError(err, ErrRefused)
	}
	for _, receiver := range receivers {
		if err := client.Rcpt(receiver.Address); err != nil {
			return mailError(err, ErrRefused)
		}
	}
	writer, err := client.Data()
	if err != nil {
		return mailError(err, ErrRefused)
	}
	if _, err := writer.Write(body); err != nil {
		return mailError(err, ErrRefused)
	}
	if err := writer.Close(); err != nil {
		return mailError(err, ErrRefused)
	}
	// The server has the email now, so a bad goodbye changes nothing.
	_ = client.Quit()
	return nil
}

// mailError says whether trying again can help. A code from 500 is a final no,
// and refused says to what.
func mailError(err error, refused string) error {
	var certificate *tls.CertificateVerificationError
	var record tls.RecordHeaderError
	if errors.As(err, &certificate) || errors.As(err, &record) {
		return errors.New(ErrMailInsecure)
	}
	var answer *textproto.Error
	if errors.As(err, &answer) && answer.Code >= 500 {
		return errors.New(refused)
	}
	return errors.New(ErrUnreachable)
}

func mailBody(from *mail.Address, receivers []*mail.Address, message Message, now time.Time) ([]byte, error) {
	names := make([]string, len(receivers))
	for index, receiver := range receivers {
		names[index] = receiver.String()
	}
	_, domain, _ := strings.Cut(from.Address, "@")
	var body bytes.Buffer
	for _, header := range [][2]string{
		{"From", from.String()},
		{"To", strings.Join(names, ", ")},
		// The encoding also keeps a line break in a name out of the headers.
		{"Subject", mime.QEncoding.Encode("utf-8", message.Title)},
		{"Date", now.Format(time.RFC1123Z)},
		{"Message-ID", "<" + rand.Text() + "@" + domain + ">"},
		{"MIME-Version", "1.0"},
		{"Content-Type", "text/plain; charset=utf-8"},
		{"Content-Transfer-Encoding", "quoted-printable"},
	} {
		body.WriteString(header[0] + ": " + header[1] + "\r\n")
	}
	body.WriteString("\r\n")
	text := message.Title
	for _, part := range []string{message.Text, message.Link} {
		if part != "" {
			text += "\n\n" + part
		}
	}
	writer := quotedprintable.NewWriter(&body)
	if _, err := writer.Write([]byte(strings.ReplaceAll(text, "\n", "\r\n") + "\r\n")); err != nil {
		return nil, err
	}
	return body.Bytes(), writer.Close()
}
