package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/furious-fury/HostForge/internal/repository"
)

func TestServiceKeepsThePreDeployCommand(t *testing.T) {
	s := newAPITestServer(t)
	project, err := s.store.CreateApplication(t.Context(), "Shop", "")
	if err != nil {
		t.Fatal(err)
	}
	service, err := s.store.CreateService(t.Context(), repository.CreateServiceInput{ApplicationID: project.ID, Name: "web", RepoURL: "https://github.com/acme/web.git", InternalPort: 3000, PreDeployCommand: "npm run migrate"})
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct{ body, want string }{
		{`{"internal_port":4000}`, `"pre_deploy_command":"npm run migrate"`},
		{`{"pre_deploy_command":" php artisan migrate "}`, `"pre_deploy_command":"php artisan migrate"`},
		{`{"pre_deploy_command":"` + strings.Repeat("a", 4097) + `"}`, "deploy_command_too_long:pre_deploy_command"},
		{`{"pre_deploy_command":""}`, `"pre_deploy_command":""`},
	} {
		recorder := httptest.NewRecorder()
		s.handleServices(recorder, httptest.NewRequest(http.MethodPatch, "/api/services/"+service.ID, strings.NewReader(test.body)))
		if !strings.Contains(recorder.Body.String(), test.want) {
			t.Errorf("%.60s = %s, want %s", test.body, recorder.Body, test.want)
		}
	}
}
