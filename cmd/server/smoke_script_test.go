package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"testing"
)

// Every update of a server with a domain ends with the smoke script, so a list
// that the API does not have makes a good update look like a failed one.
func TestSmokeScriptReadsTheRealDatabaseFields(t *testing.T) {
	script, err := os.ReadFile("../../scripts/v2-staging-api-smoke.sh")
	if err != nil {
		t.Fatal(err)
	}
	_, check, found := bytes.Cut(script, []byte(`request GET "/api/database-services/`))
	if !found {
		t.Fatal("the script no longer checks a database")
	}
	check, _, _ = bytes.Cut(check, []byte("else"))
	fields := regexp.MustCompile(`json_array "\$\{response_body\}" "(\w+)"`).FindAllSubmatch(check, -1)
	if len(fields) == 0 {
		t.Fatal("the script reads no list of a database")
	}

	s := newAPITestServer(t)
	configureGatewayAPIServer(t, s)
	app, err := s.store.CreateApplication(context.Background(), "Shop", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := s.store.ListApplicationEnvironments(context.Background(), app.ID)
	if err != nil {
		t.Fatal(err)
	}
	body, err := json.Marshal(map[string]any{
		"name": "orders", "engine": "postgresql", "version": "18",
		"environment_ids": []string{environments[0].ID}, "resource_preset": "development",
	})
	if err != nil {
		t.Fatal(err)
	}
	created := httptest.NewRecorder()
	s.handleApplications(created, httptest.NewRequest(http.MethodPost,
		"/api/applications/"+app.ID+"/database-services", bytes.NewReader(body)))
	if created.Code != http.StatusAccepted {
		t.Fatalf("status=%d body=%s", created.Code, created.Body)
	}
	id := decodeResponse(t, created)["service"].(map[string]any)["id"].(string)

	shown := httptest.NewRecorder()
	s.handleDatabaseServices(shown, httptest.NewRequest(http.MethodGet, "/api/database-services/"+id, nil))
	if shown.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", shown.Code, shown.Body)
	}
	payload := decodeResponse(t, shown)
	for _, field := range fields {
		if _, isList := payload[string(field[1])].([]any); !isList {
			t.Errorf("the script needs the list %q, but the API does not have it", field[1])
		}
	}
}
