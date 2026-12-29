// The application the end-to-end deploy tests deploy. It answers every request
// with the contents of version.txt, which the tests rewrite between deploys.
// The version "unhealthy" answers 500, so it starts but fails its health check.
package main

import (
	_ "embed"
	"io"
	"log"
	"net/http"
	"os"
	"strings"
)

//go:embed version.txt
var version string

func main() {
	http.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		if strings.TrimSpace(version) == "unhealthy" {
			w.WriteHeader(http.StatusInternalServerError)
		}
		_, _ = io.WriteString(w, version)
	})
	log.Fatal(http.ListenAndServe(":"+os.Getenv("PORT"), nil))
}
