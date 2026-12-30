package main

import (
	"errors"
	"testing"
	"time"
)

func TestContainerLogWriterSendsAShortLineWithoutMoreOutput(t *testing.T) {
	sent := make(chan string, 4)
	w := &containerJSONWriter{send: func(v any) error {
		sent <- v.(map[string]any)["d"].(string)
		return nil
	}}
	if _, err := w.Write([]byte("server started\n")); err != nil {
		t.Fatal(err)
	}
	select {
	case got := <-sent:
		if got != "server started\n" {
			t.Fatalf("sent %q", got)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("a short line was held back")
	}

	// Close sends the rest at once, and only once.
	if _, err := w.Write([]byte("bye\n")); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	time.Sleep(2 * containerLogFlushDelay)
	if got := len(sent); got != 1 {
		t.Fatalf("sent %d chunks after Close, want 1", got)
	}
}

func TestContainerLogWriterStopsAfterASendFails(t *testing.T) {
	gone := errors.New("browser is gone")
	w := &containerJSONWriter{send: func(any) error { return gone }}
	if _, err := w.Write([]byte("one\n")); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); !errors.Is(err, gone) {
		t.Fatalf("Close error = %v", err)
	}
	if _, err := w.Write([]byte("two\n")); !errors.Is(err, gone) {
		t.Fatalf("Write error = %v", err)
	}
}
