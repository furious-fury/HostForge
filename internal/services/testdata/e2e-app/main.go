// The application TestDeployEndToEnd deploys. It answers every request with
// the contents of version.txt, which the test rewrites between deploys.
package main

import (
	_ "embed"
	"io"
	"log"
	"net/http"
	"os"
)

//go:embed version.txt
var version string

func main() {
	http.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, version)
	})
	log.Fatal(http.ListenAndServe(":"+os.Getenv("PORT"), nil))
}
