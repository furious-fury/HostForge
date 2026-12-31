package docker

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/moby/moby/api/types/container"
	"github.com/moby/moby/client"
)

const testRailpackImage = "example.com/railpack@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

// Railpack starts tools that read files of the repository. The container must
// give them nothing of the server.
func TestRunBuildPlan_ContainerHasNothingOfTheServer(t *testing.T) {
	var created struct {
		container.Config
		HostConfig container.HostConfig
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.Contains(r.URL.Path, "/images/hostforge-railpack:0123456789ab/json"):
			_, _ = io.WriteString(w, `{"Id":"sha256:1"}`)
		case strings.HasSuffix(r.URL.Path, "/containers/create"):
			if err := json.NewDecoder(r.Body).Decode(&created); err != nil {
				t.Error(err)
			}
			w.WriteHeader(http.StatusCreated)
			_, _ = io.WriteString(w, `{"Id":"plan"}`)
		default:
			// The test ends here. Only what was asked for counts.
			http.Error(w, `{"message":"stop"}`, http.StatusInternalServerError)
		}
	}))
	defer server.Close()
	cli, err := client.New(client.WithHost("tcp://"+server.Listener.Addr().String()), client.WithAPIVersion("1.48"))
	if err != nil {
		t.Fatal(err)
	}
	defer cli.Close()

	_ = RunBuildPlan(context.Background(), cli, BuildPlanJob{
		Image: testRailpackImage, SourceDir: "/data/worktree", OutDir: "/data/plan", Args: []string{"prepare", BuildPlanSource}, Output: io.Discard,
	})

	host := created.HostConfig
	if created.Image != "hostforge-railpack:0123456789ab" {
		t.Errorf("image %q", created.Image)
	}
	if !host.ReadonlyRootfs || host.Privileged || !slices.Equal(host.CapDrop, []string{"ALL"}) || len(host.CapAdd) != 0 || !slices.Contains(host.SecurityOpt, "no-new-privileges") {
		t.Errorf("the container has rights: %+v", host)
	}
	if host.NetworkMode.IsHost() || host.PidMode.IsHost() || host.IpcMode.IsHost() || len(host.Binds) != 0 || len(host.VolumesFrom) != 0 {
		t.Errorf("the container shares something of the server: %+v", host)
	}
	if host.Memory <= 0 || host.PidsLimit == nil || *host.PidsLimit <= 0 {
		t.Errorf("the container has no limits: %+v", host.Resources)
	}
	if len(host.Mounts) != 2 {
		t.Fatalf("mounts %+v", host.Mounts)
	}
	if source := host.Mounts[0]; source.Source != "/data/worktree" || !source.ReadOnly {
		t.Errorf("the code can be changed: %+v", source)
	}
	if out := host.Mounts[1]; out.Source != "/data/plan" {
		t.Errorf("mounts %+v", out)
	}
	for _, value := range created.Env {
		if value != "HOME=/tmp" {
			t.Errorf("the container gets the variable %q", value)
		}
	}
}

func TestBuildPlanImage_NeedsADigest(t *testing.T) {
	if name, err := buildPlanImage("example.com/railpack:latest"); err == nil {
		t.Fatalf("got %q", name)
	}
}
