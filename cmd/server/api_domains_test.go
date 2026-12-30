package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/furious-fury/HostForge/internal/repository"
)

func TestDomainsListEveryProject(t *testing.T) {
	s := newAPITestServer(t)
	ctx := context.Background()
	get := func() *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		s.handleDomains(recorder, httptest.NewRequest(http.MethodGet, "/api/domains", nil))
		return recorder
	}
	if body := get().Body.String(); !strings.Contains(body, `"domains":[]`) {
		t.Fatalf("an empty list must not be null: %s", body)
	}
	for _, name := range []string{"Shop", "Blog"} {
		app, err := s.store.CreateApplication(ctx, name, "")
		if err != nil {
			t.Fatal(err)
		}
		environments, err := s.store.ListApplicationEnvironments(ctx, app.ID)
		if err != nil {
			t.Fatal(err)
		}
		service, err := s.store.CreateService(ctx, repository.CreateServiceInput{ApplicationID: app.ID, Name: "web", RepoURL: "https://github.com/acme/web.git", InternalPort: 3000})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.store.CreateServiceDomain(ctx, app.ID, environments[0].ID, service.ID, strings.ToLower(name)+".example.com"); err != nil {
			t.Fatal(err)
		}
	}

	recorder := get()
	domains := decodeResponse(t, recorder)["domains"].([]any)
	if recorder.Code != http.StatusOK || len(domains) != 2 {
		t.Fatalf("status=%d body=%s", recorder.Code, recorder.Body.String())
	}
	first := domains[0].(map[string]any)
	if first["domain_name"] != "blog.example.com" || first["application_name"] != "Blog" || first["service_name"] != "web" || first["environment_name"] != "Production" || first["ssl_status"] != "PENDING" || first["url"] == "" {
		t.Fatalf("unexpected first domain: %+v", first)
	}

	recorder = httptest.NewRecorder()
	s.handleDomains(recorder, httptest.NewRequest(http.MethodPost, "/api/domains", nil))
	assertAPIError(t, recorder, http.StatusMethodNotAllowed, "method_not_allowed")
}
