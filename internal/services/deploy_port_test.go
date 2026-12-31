package services

import (
	"sync"
	"testing"

	"github.com/furious-fury/HostForge/internal/config"
)

func TestReserveDeployPort_NeverGivesAPortTwice(t *testing.T) {
	store := newWorkerTestStore(t)
	cfg := &config.Config{HostPort: -1, PortStart: 42100, PortEnd: 42400}

	const deploys = 8
	ports, releases := make([]int, deploys), make([]func(), deploys)
	var wait sync.WaitGroup
	for i := range deploys {
		wait.Go(func() {
			var err error
			if ports[i], releases[i], err = reserveDeployPort(t.Context(), cfg, store); err != nil {
				t.Error(err)
			}
		})
	}
	wait.Wait()
	if t.Failed() {
		return
	}
	seen := map[int]bool{}
	for _, port := range ports {
		if seen[port] {
			t.Errorf("port %d was given twice: %v", port, ports)
		}
		seen[port] = true
	}

	// A port is free again after its deploy.
	cfg.PortStart, cfg.PortEnd = ports[0], ports[0]
	if port, _, err := reserveDeployPort(t.Context(), cfg, store); err == nil {
		t.Fatalf("port %d was given twice", port)
	}
	for _, release := range releases {
		release()
	}
	port, release, err := reserveDeployPort(t.Context(), cfg, store)
	if err != nil || port != ports[0] {
		t.Fatalf("after the deploys: port %d, %v", port, err)
	}
	release()
}
