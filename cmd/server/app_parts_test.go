package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/furious-fury/HostForge/internal/dockertest"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/gorilla/websocket"
)

func TestComposePreview(t *testing.T) {
	s := newAPITestServer(t)
	if err := s.store.UpsertGitHubInstallation(t.Context(), repository.UpsertGitHubInstallationInput{InstallationID: 42, AccountLogin: "acme"}); err != nil {
		t.Fatal(err)
	}
	s.githubRepoLister = fakeGitHubRepositoryLister{files: fstest.MapFS{
		"docker-compose.yml": {Data: []byte(`
services:
  web:
    build: .
    ports: ["80:3000"]
    environment: {SECRET: "${SECRET}"}
    volumes: ["files:/uploads", "/tmp-cache"]
    depends_on: {migrate: {condition: service_completed_successfully}}
  migrate: {build: .}
  cache: {image: "redis:7"}
volumes: {files: }
`)},
		"docs/ops/shop.prod.yml": {Data: []byte("services:\n  web:\n    image: a\n")},
		"bad/compose.yaml":       {Data: []byte("services:\n  web:\n    image: a\n    privileged: true\n")},
	}}
	get := func(change url.Values) (int, string) {
		query := url.Values{"repo_url": {"https://github.com/acme/shop.git"}, "installation_id": {"42"}, "branch": {"main"}}
		for key, value := range change {
			query[key] = value
		}
		recorder := httptest.NewRecorder()
		s.handleRepositoryCompose(recorder, httptest.NewRequest(http.MethodGet, "/api/repositories/compose?"+query.Encode(), nil))
		return recorder.Code, strings.TrimSpace(recorder.Body.String())
	}
	for _, test := range []struct {
		change url.Values
		code   int
		want   string
	}{
		{nil, 200, `{"compose":{"file":"docker-compose.yml","parts":[` +
			`{"name":"cache","image":"redis:7","keeps":[],"ports":[],"ends":false},` +
			`{"name":"migrate","image":"","keeps":[],"ports":[],"ends":true},` +
			`{"name":"web","image":"","keeps":["/uploads"],"ports":[3000],"ends":false}],` +
			`"public_part":"web","needs":["SECRET"],"problems":[]}}`},
		{url.Values{"root_directory": {"docs"}}, 200, `{"compose":{"file":"","parts":[],"public_part":"","needs":[],"problems":[]}}`},
		{url.Values{"root_directory": {"bad"}}, 200, `"problems":[{"line":4,"part":"web",`},
		{url.Values{"root_directory": {"docs"}, "compose_file": {"./ops/shop.prod.yml"}}, 200, `{"compose":{"file":"docs/ops/shop.prod.yml","parts":[{"name":"web","image":"a"`},
		{url.Values{"compose_file": {"compose.yaml"}}, 200, `"file":"",`},
		{url.Values{"compose_file": {"../compose.yaml"}}, 400, "invalid_compose_file"},
		{url.Values{"compose_file": {"/etc/compose.yaml"}}, 400, "invalid_compose_file"},
		{url.Values{"compose_file": {".env"}}, 400, "invalid_compose_file"},
		{url.Values{"root_directory": {"../other"}}, 400, "invalid_root_directory"},
		{url.Values{"branch": {""}}, 400, "missing_branch"},
		{url.Values{"installation_id": {"7"}}, 422, "github_installation_not_found"},
		{url.Values{"repo_url": {"https://example.com/acme/shop"}}, 422, "invalid_github_repository"},
	} {
		if code, body := get(test.change); code != test.code || !strings.Contains(body, test.want) {
			t.Errorf("%v = %d %s\nwant %d %s", test.change, code, body, test.code, test.want)
		}
	}
	s.githubRepoLister = fakeGitHubRepositoryLister{err: http.ErrHandlerTimeout}
	if code, body := get(nil); code != http.StatusBadGateway || !strings.Contains(body, "compose_file_read_failed") {
		t.Errorf("GitHub error = %d %s", code, body)
	}
}

// composeApp is an app with three parts: web has the address, migrate ended,
// and worker crashes.
func composeApp(t *testing.T, s *server) (serviceID, deploymentID string) {
	t.Helper()
	deployment, _, _ := createStreamingDeployment(t, s, "")
	for _, part := range []repository.AttachContainerInput{{Part: "web", HostPort: 20001, InternalPort: 3000}, {Part: "migrate"}, {Part: "worker"}} {
		part.DeploymentID, part.DockerContainerID = deployment.ID, part.Part
		row, err := s.store.AttachContainer(t.Context(), part)
		if err != nil {
			t.Fatal(err)
		}
		if part.Part == "migrate" {
			if err := s.store.UpdateContainerStatus(t.Context(), row.ID, partFinished); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := s.store.UpdateDeploymentStatus(t.Context(), deployment.ID, "SUCCESS", ""); err != nil {
		t.Fatal(err)
	}
	if err := s.store.ActivateServiceDeployment(t.Context(), deployment.ServiceID, deployment.EnvironmentID, deployment.ID); err != nil {
		t.Fatal(err)
	}
	s.dockerClient = dockertest.NewClient(t, func(request *http.Request) (*http.Response, error) {
		id := strings.Split(request.URL.Path, "/")[3]
		if strings.HasSuffix(request.URL.Path, "/logs") {
			if id == "worker" && request.URL.Query().Get("since") != "" {
				return dockertest.Response(request, http.StatusNotFound, `{"message":"gone"}`), nil
			}
			return dockertest.Response(request, http.StatusOK, dockerLogFrame("first of "+id+"\nlast of ")+dockerLogFrame(id)), nil
		}
		state := map[string]string{
			"web":     `{"State":{"Status":"running","StartedAt":"2026-01-01T00:00:00Z"}}`,
			"migrate": `{"State":{"Status":"exited"},"HostConfig":{"RestartPolicy":{"Name":"no"}}}`,
			"worker":  `{"State":{"Status":"restarting","ExitCode":3},"RestartCount":2}`,
		}
		return dockertest.Response(request, http.StatusOK, state[id]), nil
	})
	return deployment.ServiceID, deployment.ID
}

func dockerLogFrame(text string) string {
	header := []byte{1, 0, 0, 0, 0, 0, 0, 0}
	binary.BigEndian.PutUint32(header[4:], uint32(len(text)))
	return string(header) + text
}

func TestServiceStateHasTheParts(t *testing.T) {
	s := newAPITestServer(t)
	serviceID, _ := composeApp(t, s)
	recorder := httptest.NewRecorder()
	s.handleServices(recorder, httptest.NewRequest(http.MethodGet, "/api/services/"+serviceID, nil))
	var answer struct {
		States []struct {
			Container struct {
				HostPort int             `json:"host_port"`
				PartDown string          `json:"part_down"`
				Runtime  json.RawMessage `json:"runtime"`
				Parts    json.RawMessage `json:"parts"`
			} `json:"current_container"`
		} `json:"environment_states"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &answer); err != nil || len(answer.States) == 0 {
		t.Fatalf("%v: %s", err, recorder.Body)
	}
	got := answer.States[0].Container
	for _, state := range answer.States {
		if state.Container.HostPort > 0 {
			got = state.Container
		}
	}
	if got.HostPort != 20001 || got.PartDown != "worker" || string(got.Runtime) != `{"state":"crashing","restarts":2,"exit_code":3}` {
		t.Errorf("app = %+v, runtime %s", got, got.Runtime)
	}
	if want := `[{"name":"web","public":true,"status":"RUNNING","runtime":{"state":"running","restarts":0}},` +
		`{"name":"migrate","public":false,"status":"FINISHED","runtime":{"state":"finished","restarts":0}},` +
		`{"name":"worker","public":false,"status":"RUNNING","runtime":{"state":"crashing","restarts":2,"exit_code":3}}]`; string(got.Parts) != want {
		t.Errorf("parts = %s\nwant %s", got.Parts, want)
	}
}

func TestLogOfAnAppWithParts(t *testing.T) {
	s, httpServer := newDeploymentLogTestEndpoint(t)
	_, deploymentID := composeApp(t, s)
	read := func(part string, enough func(string) bool) (text string, last map[string]any) {
		t.Helper()
		query := url.Values{"source": {"container"}, "part": {part}}
		conn, _, err := websocket.DefaultDialer.Dial(deploymentLogWebSocketURL(httpServer.URL, deploymentID, query.Encode()), http.Header{"Authorization": {"Bearer test-management-token"}})
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()
		for !enough(text) {
			last = readLogFrame(t, conn)
			if chunk, ok := last["d"].(string); ok {
				text += chunk
			}
			if last["t"] == "end" || last["t"] == "error" {
				break
			}
		}
		return text, last
	}
	all, _ := read("", func(text string) bool { return strings.Count(text, "\n") >= 6 })
	for _, line := range []string{"web     | first of web\n", "web     | last of web\n", "migrate | last of migrate\n", "worker  | first of worker\n"} {
		if strings.Count(all, line) != 1 {
			t.Errorf("log misses %q:\n%s", line, all)
		}
	}
	never := func(string) bool { return false }
	if text, last := read("migrate", never); text != "first of migrate\nlast of migrate" || last["reason"] != "part_finished" {
		t.Errorf("migrate = %q, %v", text, last)
	}
	if _, last := read("nobody", never); last["code"] != "container_not_found" {
		t.Errorf("unknown part = %v", last)
	}
}

func TestPrefixWriterKeepsLinesWhole(t *testing.T) {
	var out bytes.Buffer
	w := &prefixWriter{prefix: "web | ", out: &out}
	for _, text := range []string{"a", "b\nc\n\nd", "e"} {
		if _, err := w.Write([]byte(text)); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Flush(); err != nil || out.String() != "web | ab\nweb | c\nweb | \nweb | de\n" {
		t.Errorf("out = %q, %v", out.String(), err)
	}
	out.Reset()
	if _, err := w.Write(bytes.Repeat([]byte("x"), maxLogLine)); err != nil || out.Len() == 0 {
		t.Errorf("a line without an end never shows: %v", err)
	}
}

func TestServiceKeepsTheChosenPart(t *testing.T) {
	s := newAPITestServer(t)
	project, err := s.store.CreateApplication(t.Context(), "Shop", "")
	if err != nil {
		t.Fatal(err)
	}
	service, err := s.store.CreateService(t.Context(), repository.CreateServiceInput{ApplicationID: project.ID, Name: "web", RepoURL: "https://github.com/acme/web.git", DeployRuntime: "compose", InternalPort: 3000, PublicPart: "web"})
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct{ method, path, body, want string }{
		{http.MethodPatch, "", `{"internal_port":4000}`, `"public_part":"web"`},
		{http.MethodPatch, "", `{"public_part":"api"}`, `"public_part":"api"`},
		{http.MethodPatch, "", `{"public_part":"no such/part"}`, "invalid_public_part"},
		{http.MethodPatch, "", `{"compose_file":" ./ops/prod.yml "}`, `"compose_file":"ops/prod.yml"`},
		{http.MethodPatch, "", `{"internal_port":4000}`, `"compose_file":"ops/prod.yml"`},
		{http.MethodPatch, "", `{"compose_file":"../prod.yml"}`, "invalid_compose_file"},
		{http.MethodPatch, "", `{"compose_file":""}`, `"compose_file":""`},
		{http.MethodPost, "/storage", `{"path":"/data"}`, "storage_in_compose_file"},
	} {
		recorder := httptest.NewRecorder()
		s.handleServices(recorder, httptest.NewRequest(test.method, "/api/services/"+service.ID+test.path, strings.NewReader(test.body)))
		if !strings.Contains(recorder.Body.String(), test.want) {
			t.Errorf("%s %s = %s, want %s", test.method, test.body, recorder.Body, test.want)
		}
	}
}
