package docker

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/moby/moby/api/types/container"
)

// A Compose file comes from outside HostForge, so its containers get no more
// rights than they need, and no port that the whole network can reach.
func TestRunPartKeepsAPartInItsPlace(t *testing.T) {
	run := func(t *testing.T, opts PartOptions) (created struct {
		container.Config
		HostConfig container.HostConfig
	}, calls []string) {
		t.Helper()
		cli := newDockerHTTPTestClient(t, func(request *http.Request) (*http.Response, error) {
			path := request.URL.Path
			switch {
			case strings.HasSuffix(path, "/containers/create"):
				if err := json.NewDecoder(request.Body).Decode(&created); err != nil {
					t.Error(err)
				}
				return dockerResponse(request, http.StatusCreated, `{"Id":"part"}`), nil
			case request.Method == http.MethodGet:
				return dockerResponse(request, http.StatusOK, `{"Id":"shared","Labels":{"`+ManagedLabel+`":"true","`+ResourceTypeLabel+`":"`+sharedNetworkType+`"}}`), nil
			}
			calls = append(calls, path[strings.Index(path[1:], "/")+1:])
			return dockerResponse(request, http.StatusNoContent, ""), nil
		})
		if _, err := RunPart(t.Context(), cli, opts); err != nil {
			t.Fatal(err)
		}
		return created, calls
	}

	private, calls := run(t, PartOptions{ImageRef: "redis:7", NetworkName: "app", Volumes: []VolumeMount{{Name: "data", Path: "/data"}, {Path: "/cache"}}})
	host := private.HostConfig
	if host.Privileged || !slices.Equal(host.CapDrop, []string{"ALL"}) || len(host.CapAdd) != len(partCapabilities) || !slices.Equal(host.SecurityOpt, []string{"no-new-privileges"}) {
		t.Errorf("rights = %+v", host)
	}
	if len(host.PortBindings) != 0 || host.NetworkMode.IsHost() || len(host.Binds) != 0 {
		t.Errorf("a private part reaches the server: %+v", host)
	}
	if len(host.Mounts) != 2 || host.Mounts[0].Source != "data" || host.Mounts[1].Source != "" {
		t.Errorf("mounts = %+v", host.Mounts)
	}
	if want := []string{"/networks/shared/connect", "/containers/part/start"}; !slices.Equal(calls, want) {
		t.Errorf("calls = %v, want %v", calls, want)
	}

	public, _ := run(t, PartOptions{ImageRef: "web", HostPort: 20001, ContainerPort: 3000, DropCapabilities: []string{"ALL"}})
	if len(public.HostConfig.CapAdd) != 0 {
		t.Errorf("cap_drop ALL still leaves %v", public.HostConfig.CapAdd)
	}
	for port, bindings := range public.HostConfig.PortBindings {
		if port.Num() != 3000 || len(bindings) != 1 || !bindings[0].HostIP.IsLoopback() || bindings[0].HostPort != "20001" {
			t.Errorf("port %s = %+v", port, bindings)
		}
	}
	if len(public.HostConfig.PortBindings) != 1 {
		t.Errorf("ports = %v", public.HostConfig.PortBindings)
	}
}

func TestAPartFinishesOnlyWhenDockerLeavesItOff(t *testing.T) {
	for policy, want := range map[container.RestartPolicyMode]AppState{
		container.RestartPolicyDisabled: AppFinished, container.RestartPolicyOnFailure: AppFinished, container.RestartPolicyUnlessStopped: AppStopped,
	} {
		for code, want := range map[int]AppState{0: want, 1: AppStopped} {
			got := inspectedRuntime(container.InspectResponse{
				State:      &container.State{Status: container.StateExited, ExitCode: code},
				HostConfig: &container.HostConfig{RestartPolicy: container.RestartPolicy{Name: policy}},
			}, time.Now())
			if got.State != want {
				t.Errorf("policy %s, exit code %d = %s, want %s", policy, code, got.State, want)
			}
		}
	}
}
