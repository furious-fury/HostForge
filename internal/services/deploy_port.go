package services

import (
	"context"
	"sync"

	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
)

// deployPorts has the ports of the deploys that run now. The database knows a
// port only once its container started, which is after the build.
var deployPorts = struct {
	sync.Mutex
	taken map[int]struct{}
}{taken: map[int]struct{}{}}

// reserveDeployPort picks the port for a new container. No other deploy gets it
// until release, so call release only when the container is saved or gone.
func reserveDeployPort(ctx context.Context, cfg *config.Config, store *repository.Store) (port int, release func(), err error) {
	deployPorts.Lock()
	defer deployPorts.Unlock()
	// Read under the lock: a deploy that ends now has its port in one of the two.
	unavailable, err := store.ListAllocatedHostPorts(ctx, "")
	if err != nil {
		return 0, nil, ErrCode("reserved_ports_lookup_failed", err)
	}
	for taken := range deployPorts.taken {
		unavailable[taken] = struct{}{}
	}
	port, err = docker.PickHostPortAvoiding(cfg.HostPort, cfg.PortStart, cfg.PortEnd, unavailable)
	if err != nil {
		return 0, nil, ErrCode("host_port_selection_failed", err)
	}
	deployPorts.taken[port] = struct{}{}
	return port, func() {
		deployPorts.Lock()
		defer deployPorts.Unlock()
		delete(deployPorts.taken, port)
	}, nil
}
