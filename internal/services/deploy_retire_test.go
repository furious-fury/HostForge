package services

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/dockertest"
	"github.com/furious-fury/HostForge/internal/models"
)

type fakeRoutes map[int]bool

func (r fakeRoutes) RoutesTo(hostPort int) bool { return r[hostPort] }

// A replaced container outlives the deploy that replaced it until Caddy has
// moved away from its port and the requests it already had could finish.
func TestRetirerKeepsAReplacedContainerUntilCaddyHasSwitched(t *testing.T) {
	const oldPort = 18081 // docker-orphan in the fixture
	store, serviceID, environmentID := seedSweepFixture(t)
	ctx := context.Background()
	superseded, err := store.ListSweepableDeployContainers(ctx)
	if err != nil || len(superseded) != 1 {
		t.Fatalf("fixture: %+v, %v", superseded, err)
	}
	if err := store.UpdateDeploymentStatus(ctx, superseded[0].DeploymentID, models.DeploymentSuccess, ""); err != nil {
		t.Fatal(err)
	}

	removed := false
	dockerClient := dockertest.NewClient(t, func(request *http.Request) (*http.Response, error) {
		if strings.Contains(request.URL.Path, "docker-live") {
			t.Errorf("touched the active container: %s %s", request.Method, request.URL.Path)
		}
		switch request.Method {
		case http.MethodGet:
			return dockertest.Response(request, http.StatusOK, inspectBody("docker-orphan", "application-container", serviceID, environmentID)), nil
		case http.MethodDelete:
			removed = true
		}
		return dockertest.Response(request, http.StatusNoContent, ""), nil
	})

	routes := fakeRoutes{oldPort: true}
	retirer := &containerRetirer{log: discardLog(), store: store, docker: dockerClient, routes: routes}
	start := time.Now()
	passAt := func(offset time.Duration, wantRemoved bool, why string) {
		t.Helper()
		retirer.pass(ctx, start.Add(offset))
		if removed != wantRemoved {
			t.Fatalf("%s: removed = %v, want %v", why, removed, wantRemoved)
		}
	}

	passAt(0, false, "Caddy still routes to it")
	passAt(time.Hour, false, "Caddy still routes to it, however long that takes")
	routes[oldPort] = false
	passAt(2*time.Hour, false, "just switched, requests may be in flight")
	passAt(2*time.Hour+retireGrace-time.Second, false, "inside the grace period")
	passAt(2*time.Hour+retireGrace, true, "grace period over")

	left, err := store.ListSupersededDeployContainers(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(left) != 0 {
		t.Fatalf("row still selected after removal: %+v", left)
	}
}

// A container that is not ours stays, and is not retried on every pass.
func TestRetirerBacksOffFromAContainerItCannotRemove(t *testing.T) {
	store, _, environmentID := seedSweepFixture(t)
	ctx := context.Background()
	superseded, err := store.ListSweepableDeployContainers(ctx)
	if err != nil || len(superseded) != 1 {
		t.Fatalf("fixture: %+v, %v", superseded, err)
	}
	if err := store.UpdateDeploymentStatus(ctx, superseded[0].DeploymentID, models.DeploymentSuccess, ""); err != nil {
		t.Fatal(err)
	}

	inspections := 0
	dockerClient := dockertest.NewClient(t, func(request *http.Request) (*http.Response, error) {
		if request.Method != http.MethodGet {
			t.Errorf("tried to change a container it does not own: %s %s", request.Method, request.URL.Path)
		}
		inspections++
		return dockertest.Response(request, http.StatusOK, inspectBody("docker-orphan", "application-container", "someone-else", environmentID)), nil
	})
	retirer := &containerRetirer{log: discardLog(), store: store, docker: dockerClient, routes: fakeRoutes{}}
	start := time.Now()
	for offset := time.Duration(0); offset < retireRetry; offset += retireInterval {
		retirer.pass(ctx, start.Add(offset))
	}
	if inspections != 1 {
		t.Fatalf("inspected %d times within %s, want 1", inspections, retireRetry)
	}
}
