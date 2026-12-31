package compose

import (
	"context"
	"errors"
	"io/fs"
	"reflect"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

func load(t *testing.T, file string, options Options) (App, error) {
	t.Helper()
	return Load(context.Background(), "docker-compose.yml", []byte(strings.TrimLeft(file, "\n")), options)
}

func TestLoadReadsATypicalFile(t *testing.T) {
	repository := fstest.MapFS{
		".env":           {Data: []byte("TAG=7\nDB_PASSWORD=from-file\n")},
		"config/app.env": {Data: []byte("LEVEL=info\nGREETING=${TAG}\n")},
	}
	app, err := load(t, `
x-shared: &shared
  restart: unless-stopped
  labels: [a=b]
services:
  web:
    <<: *shared
    build:
      context: ./web
      args: {MODE: production}
    command: npm run "start now"
    ports: ["8080:3000", "53:53/udp"]
    environment:
      DATABASE_URL: postgres://app:${DB_PASSWORD}@db/app
      API_KEY:
      UNKNOWN:
    env_file: [config/app.env]
    depends_on:
      db: {condition: service_healthy}
      migrate: {condition: service_completed_successfully}
    volumes: ["uploads:/uploads", "/app/cache"]
  migrate:
    build: ./web
    env_file: .env.production
  db:
    image: postgres:${TAG}
    container_name: main-db
    environment: ["POSTGRES_PASSWORD=${DB_PASSWORD}"]
    cap_drop: [ALL]
    healthcheck:
      test: pg_isready
      interval: 2s
      retries: 5
    volumes:
      - type: volume
        source: data
        target: /var/lib/postgresql/data/
volumes: {data: {}, uploads: }
networks: {default: {}}
`, Options{Vars: map[string]string{"DB_PASSWORD": "secret", "API_KEY": "key"}, ReadFile: repository.ReadFile})
	if err != nil {
		t.Fatal(err)
	}
	var order []string
	for _, part := range app.Parts {
		order = append(order, part.Name)
	}
	if got := strings.Join(order, " "); got != "db migrate web" {
		t.Errorf("start order = %s", got)
	}
	web, _ := app.Part("web")
	if !reflect.DeepEqual(web.Command, []string{"npm", "run", "start now"}) || web.Entrypoint != nil || !reflect.DeepEqual(web.Ports, []int{3000}) || web.Awaited || web.Restart != "unless-stopped" {
		t.Errorf("web = %+v", web)
	}
	if want := (&Build{Context: "web", Dockerfile: "web/Dockerfile", Args: map[string]string{"MODE": "production"}}); !reflect.DeepEqual(web.Build, want) {
		t.Errorf("web build = %+v", web.Build)
	}
	// The variables of the app win over the .env in the repository.
	if want := map[string]string{"DATABASE_URL": "postgres://app:secret@db/app", "API_KEY": "key", "DB_PASSWORD": "secret", "LEVEL": "info", "GREETING": "7"}; !reflect.DeepEqual(web.Env, want) {
		t.Errorf("web env = %v", web.Env)
	}
	if want := []Mount{{Volume: "uploads", Path: "/uploads"}, {Path: "/app/cache"}}; !reflect.DeepEqual(web.Mounts, want) {
		t.Errorf("web mounts = %+v", web.Mounts)
	}
	// An env file that is not in the repository means the variables of the app.
	if migrate, _ := app.Part("migrate"); !migrate.Awaited || migrate.Restart != "" || migrate.Env["API_KEY"] != "key" {
		t.Errorf("migrate = %+v", migrate)
	}
	db, _ := app.Part("db")
	if db.Image != "postgres:7" || db.Build != nil || !reflect.DeepEqual(db.DropCapabilities, []string{"ALL"}) || !reflect.DeepEqual(db.Aliases, []string{"main-db"}) {
		t.Errorf("db = %+v", db)
	}
	// An image from outside does not see the variables that it does not name.
	if want := map[string]string{"POSTGRES_PASSWORD": "secret"}; !reflect.DeepEqual(db.Env, want) {
		t.Errorf("db env = %v", db.Env)
	}
	if want := (&Health{Test: []string{"CMD-SHELL", "pg_isready"}, Interval: 2 * time.Second, Retries: 5}); !reflect.DeepEqual(db.Health, want) {
		t.Errorf("db health = %+v", db.Health)
	}
	if want := []Mount{{Volume: "data", Path: "/var/lib/postgresql/data"}}; !reflect.DeepEqual(db.Mounts, want) {
		t.Errorf("db mounts = %+v", db.Mounts)
	}
	if part, port := app.Suggest(); part != "web" || port != 3000 {
		t.Errorf("suggested %s:%d", part, port)
	}
}

func TestLoadRefusesWhatReachesTheServer(t *testing.T) {
	cases := map[string]struct {
		file, message string
		line          int
	}{
		"privileged":        {"services:\n  a:\n    image: x\n    privileged: true", `"privileged" gives this part control`, 4},
		"capabilities":      {"services:\n  a:\n    image: x\n    cap_add: [SYS_ADMIN]", `"cap_add"`, 4},
		"host network":      {"services:\n  a:\n    image: x\n    network_mode: host", `"network_mode"`, 4},
		"host processes":    {"services:\n  a:\n    image: x\n    pid: host", `"pid"`, 4},
		"devices":           {"services:\n  a:\n    image: x\n    devices: [/dev/sda]", `"devices"`, 4},
		"no seccomp":        {"services:\n  a:\n    image: x\n    security_opt: [seccomp:unconfined]", `"security_opt"`, 4},
		"docker socket":     {"services:\n  a:\n    image: x\n    volumes:\n      - files:/d\n      - /var/run/docker.sock:/var/run/docker.sock\nvolumes: {files: }", `"/var/run/docker.sock" is a folder of the server`, 6},
		"repository folder": {"services:\n  a:\n    image: x\n    volumes: [./conf:/etc/conf]", `is a folder of the server`, 4},
		"long bind":         {"services:\n  a:\n    image: x\n    volumes: [{type: bind, source: /, target: /host}]", `"/" is a folder of the server`, 4},
		"disguised bind":    {"services:\n  a:\n    image: x\n    volumes: [root:/host]\nvolumes:\n  root:\n    driver_opts: {type: none, o: bind, device: /}", `Volume "root" has its own driver`, 6},
		"external volume":   {"services:\n  a:\n    image: x\n    volumes: [files:/v]\nvolumes:\n  files: {external: true}", `Volume "files"`, 6},
		"image of an app":   {"services:\n  a:\n    image: hostforge/shop-web:abc", `"hostforge/shop-web:abc" is a name for the images that HostForge builds`, 3},
		"with its registry": {"services:\n  a:\n    image: docker.io/hostforge/shop-web:abc", "is a name for the images that HostForge builds", 3},
		"through an anchor": {"x-a: &a\n  privileged: true\nservices:\n  a:\n    <<: *a\n    image: x", `"privileged"`, 4},
		"through extends":   {"services:\n  b:\n    image: x\n    privileged: true\n  a:\n    extends: b", `"privileged"`, 4},
		"other file":        {"services:\n  a:\n    extends: {file: ../../etc/x.yml, service: b}", `"extends" can only use`, 3},
		"include":           {"include: [other.yml]\nservices:\n  a:\n    image: x", `"include"`, 1},
		"build outside":     {"services:\n  a:\n    build: ../..", "folder of this repository", 3},
		"build from a URL":  {"services:\n  a:\n    build: https://example.com/x.git", "folder of this repository", 3},
		"absolute build":    {"services:\n  a:\n    build: /etc", "folder of this repository", 3},
		"dockerfile":        {"services:\n  a:\n    build:\n      context: .\n      dockerfile: ../Dockerfile", "Dockerfile must be in this repository", 5},
		"env file":          {"services:\n  a:\n    image: x\n    env_file: ../../../etc/hostforge.env", "is not in this repository", 4},
		"secrets":           {"services:\n  a:\n    image: x\n    secrets: [s]\nsecrets: {s: {file: /etc/passwd}}", `"secrets" yet`, 4},
		"build secrets":     {"services:\n  a:\n    build:\n      context: .\n      secrets: [s]\nsecrets: {s: {file: /etc/passwd}}", `"secrets" yet`, 5},
		"copies":            {"services:\n  a:\n    image: x\n    deploy:\n      replicas: 3", "one copy", 5},
		"whole container":   {"services:\n  a:\n    image: x\n    volumes: [files:/]\nvolumes: {files: }", "full path", 4},
		"cycle":             {"services:\n  a: {image: x, depends_on: [b]}\n  b: {image: x, depends_on: [a]}", "", 0},
		"nothing to run":    {"services: {}", "no services", 0},
		"not yaml":          {"services: [", "not valid YAML", 0},
		"not compose":       {"hello: world", "", 0},
		"no value":          {"services:\n  a:\n    image: ${TAG:?Set TAG first}", "Set TAG first", 0},
	}
	for name, test := range cases {
		t.Run(name, func(t *testing.T) {
			for _, preview := range []bool{false, true} {
				if preview && name == "no value" {
					continue
				}
				_, err := load(t, test.file, Options{Preview: preview})
				var problems Problems
				if !errors.As(err, &problems) {
					t.Fatalf("preview %t: error = %v, want problems", preview, err)
				}
				if !strings.Contains(problems[0].Message, test.message) || problems[0].Line != test.line {
					t.Errorf("preview %t: got %v, want line %d %q", preview, problems, test.line, test.message)
				}
			}
		})
	}
}

func TestPreviewListsMissingVariables(t *testing.T) {
	app, err := load(t, `
services:
  web:
    image: ${IMAGE:-nginx}
    ports: ["${PORT}:80"]
    environment:
      KEY: ${KEY:?needed}
      EMPTY: ${EMPTY:-}
      PRICE: $$5
      KNOWN: $KNOWN
`, Options{Preview: true, ReadFile: fstest.MapFS{".env": {Data: []byte("KNOWN=1")}}.ReadFile})
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"KEY", "PORT"}; !reflect.DeepEqual(app.Needs, want) {
		t.Errorf("needs = %v, want %v", app.Needs, want)
	}
	if app.Parts[0].Image != "nginx" {
		t.Errorf("image = %s", app.Parts[0].Image)
	}
}

func TestLoadStopsWhenAFileCannotBeRead(t *testing.T) {
	broken := errors.New("disk is gone")
	_, err := load(t, "services: {a: {image: x}}", Options{ReadFile: func(string) ([]byte, error) { return nil, broken }})
	if !errors.Is(err, broken) {
		t.Fatalf("error = %v", err)
	}
	if _, err := load(t, "services: {a: {image: x}}", Options{ReadFile: func(string) ([]byte, error) { return nil, fs.ErrNotExist }}); err != nil {
		t.Fatal(err)
	}
}
