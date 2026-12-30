package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestDatabasesListEveryProjectWithoutSecrets(t *testing.T) {
	s := newAPITestServer(t)
	get := func() *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		s.handleDatabases(recorder, httptest.NewRequest(http.MethodGet, "/api/databases", nil))
		return recorder
	}
	if body := get().Body.String(); !strings.Contains(body, `"databases":[]`) {
		t.Fatalf("an empty list must not be null: %s", body)
	}
	for _, name := range []string{"Shop", "Blog"} {
		app, err := s.store.CreateApplication(context.Background(), name, "")
		if err != nil {
			t.Fatal(err)
		}
		environments, err := s.store.ListApplicationEnvironments(context.Background(), app.ID)
		if err != nil {
			t.Fatal(err)
		}
		body := `{"name":"cache","engine":"redis","version":"8.8","environment_ids":["` + environments[0].ID + `"],"resource_preset":"development"}`
		recorder := httptest.NewRecorder()
		s.handleApplications(recorder, httptest.NewRequest(http.MethodPost, "/api/applications/"+app.ID+"/database-services", strings.NewReader(body)))
		if recorder.Code != http.StatusAccepted {
			t.Fatalf("create status=%d body=%s", recorder.Code, recorder.Body.String())
		}
	}

	recorder := get()
	databases := decodeResponse(t, recorder)["databases"].([]any)
	if recorder.Code != http.StatusOK || len(databases) != 2 {
		t.Fatalf("status=%d body=%s", recorder.Code, recorder.Body.String())
	}
	first := databases[0].(map[string]any)
	if first["application_name"] != "Blog" || first["service_name"] != "cache" || first["engine"] != "redis" || first["status"] != "provisioning" || first["current_operation"] != "provision" {
		t.Fatalf("unexpected first database: %+v", first)
	}
	if strings.Contains(recorder.Body.String(), "password") {
		t.Fatalf("the list exposes a credential: %s", recorder.Body.String())
	}

	recorder = httptest.NewRecorder()
	s.handleDatabases(recorder, httptest.NewRequest(http.MethodPost, "/api/databases", nil))
	assertAPIError(t, recorder, http.StatusMethodNotAllowed, "method_not_allowed")
}
