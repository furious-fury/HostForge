//go:build e2e

package services_test

import (
	"context"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/docker"
)

const (
	sharedNetworkDatabase = "valkey/valkey:9.0-alpine"
	// A small web server on port 5000 that has a shell and needs no
	// capabilities, because app containers get none.
	sharedNetworkApp = "registry:2"
)

// TestSharedNetworkEndToEnd puts a database and two apps in three projects.
// Both apps must log in to the database by its host name: the one that started
// on the shared network, and the one that joined it while it was running.
func TestSharedNetworkEndToEnd(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	t.Cleanup(cancel)
	cli, err := docker.NewClient(ctx)
	if err != nil {
		t.Fatalf("docker is required: %v", err)
	}
	t.Cleanup(func() { _ = cli.Close() })
	for _, image := range []string{sharedNetworkDatabase, sharedNetworkApp} {
		if err := docker.PullImage(ctx, cli, image); err != nil {
			t.Fatal(err)
		}
	}

	run := strconv.FormatInt(time.Now().UnixNano(), 36)
	host := "e2e-database-" + run
	project := func(name string) (string, map[string]string) {
		id := "e2e-" + name + "-" + run
		if _, err := docker.EnsureEnvironmentNetwork(ctx, cli, id, id); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if _, err := docker.RemoveEnvironmentNetworkIfEmpty(context.Background(), cli, id); err != nil {
				t.Errorf("clean up network: %v", err)
			}
		})
		return docker.EnvironmentNetworkName(id), map[string]string{docker.ApplicationIDLabel: id, docker.EnvironmentIDLabel: id}
	}
	cleanUp := func(id string) {
		t.Cleanup(func() {
			if err := docker.StopAndRemoveWithTimeout(context.Background(), cli, id, 1); err != nil {
				t.Errorf("clean up container: %v", err)
			}
		})
	}

	network, labels := project("database")
	volume, err := docker.EnsureManagedVolume(ctx, cli, "hostforge-"+host, labels)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := docker.RemoveManagedVolume(context.Background(), cli, volume); err != nil {
			t.Errorf("clean up volume: %v", err)
		}
	})
	database, err := docker.RunManagedContainer(ctx, cli, docker.ManagedContainerOptions{
		ImageRef: sharedNetworkDatabase, ContainerName: "hostforge-" + host,
		Command: []string{"valkey-server", "--requirepass", "secret"}, Labels: labels,
		NetworkName: network, NetworkAliases: []string{host}, SharedNetwork: true,
		VolumeName: volume, VolumeTarget: "/data", CPULimitMillis: 500, MemoryLimitBytes: 128 << 20,
	})
	if err != nil {
		t.Fatal(err)
	}
	cleanUp(database)

	startApp := func(name string, shared bool) (string, int) {
		network, labels := project(name)
		labels[docker.ManagedLabel], labels[docker.ResourceTypeLabel] = "true", "application-container"
		port := freePort(t)
		id, err := docker.RunContainer(ctx, cli, docker.RunOptions{
			ImageRef: sharedNetworkApp, ContainerName: "hostforge-e2e-" + name + "-" + run,
			ContainerPort: 5000, HostPort: port, NetworkName: network, SharedNetwork: shared, Labels: labels,
		})
		if err != nil {
			t.Fatal(err)
		}
		cleanUp(id)
		return id, port
	}
	login := func(app string) error {
		reply, err := docker.ExecOutput(ctx, cli, app, []string{"sh", "-c", `printf 'AUTH secret\r\nPING\r\nQUIT\r\n' | nc -w 2 "$1" 6379`, "sh", host}, nil)
		if err == nil && !strings.Contains(reply, "+PONG") {
			err = fmt.Errorf("database answered %q", reply)
		}
		return err
	}

	newApp, _ := startApp("new-app", true)
	eventually(t, "a new app to reach the database of another project", func() error { return login(newApp) })

	oldApp, port := startApp("old-app", false)
	if err := login(oldApp); err == nil {
		t.Fatal("an app outside the shared network must not find the database")
	}
	// A connection that is open during the join must survive it.
	var connection net.Conn
	request := func() error {
		_ = connection.SetDeadline(time.Now().Add(5 * time.Second))
		if _, err := io.WriteString(connection, "GET /v2/ HTTP/1.1\r\nHost: app\r\n\r\n"); err != nil {
			return err
		}
		reply := make([]byte, 1024)
		n, err := connection.Read(reply)
		if err == nil && !strings.HasPrefix(string(reply[:n]), "HTTP/1.1 200") {
			err = fmt.Errorf("app answered %q", reply[:n])
		}
		return err
	}
	eventually(t, "the running app to answer", func() (err error) {
		if connection, err = net.Dial("tcp", "127.0.0.1:"+strconv.Itoa(port)); err != nil {
			return err
		}
		if err = request(); err != nil {
			_ = connection.Close()
		}
		return err
	})
	defer connection.Close()
	if _, err := docker.JoinSharedNetwork(ctx, cli); err != nil {
		t.Fatal(err)
	}
	eventually(t, "a running app to reach the database after it joined", func() error { return login(oldApp) })
	if err := request(); err != nil {
		t.Fatalf("the open connection broke during the join: %v", err)
	}
}

func freePort(t *testing.T) int {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	return listener.Addr().(*net.TCPAddr).Port
}
