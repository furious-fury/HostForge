// The application the end-to-end deploy tests deploy. It answers every request
// with the contents of version.txt, which the tests rewrite between deploys.
// The version "unhealthy" answers 500, so it starts but fails its health check.
// A "sleep" query parameter, such as ?sleep=2s, delays the answer. A request to
// /crash ends the application with exit code 3. A POST to /data/note saves its
// body in that file, and a GET reads it.
package main

import (
	_ "embed"
	"io"
	"log"
	"net/http"
	"os"
	"strings"
	"time"
)

//go:embed version.txt
var version string

func main() {
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if delay, err := time.ParseDuration(r.URL.Query().Get("sleep")); err == nil {
			time.Sleep(delay)
		}
		if strings.TrimSpace(version) == "unhealthy" {
			w.WriteHeader(http.StatusInternalServerError)
		}
		_, _ = io.WriteString(w, version)
	})
	http.HandleFunc("GET /data/note", func(w http.ResponseWriter, r *http.Request) { http.ServeFile(w, r, "/data/note") })
	http.HandleFunc("POST /data/note", func(w http.ResponseWriter, r *http.Request) {
		note, err := io.ReadAll(r.Body)
		if err == nil {
			err = os.WriteFile("/data/note", note, 0o600)
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
		}
	})
	http.HandleFunc("/crash", func(http.ResponseWriter, *http.Request) { os.Exit(3) })
	log.Fatal(http.ListenAndServe(":"+os.Getenv("PORT"), nil))
}
