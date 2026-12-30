//go:build e2e

package services_test

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/pem"
	"fmt"
	"log/slog"
	"math/big"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/crypto/envcrypt"
	"github.com/furious-fury/HostForge/internal/database"
	"github.com/furious-fury/HostForge/internal/docker"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/services"
	"github.com/furious-fury/HostForge/internal/workers"
)

// TestDatabaseGatewayEndToEnd opens a real database on a chosen port, signs in
// from outside, and checks that turning it off closes the port. It uses the
// gateway image that HostForge ships, plus a test authority, because no public
// one signs a certificate for this machine.
func TestDatabaseGatewayEndToEnd(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	const hostname = "postgres.198-51-100-7.sslip.io"
	dir := t.TempDir()
	writeTestCertificate(t, dir, hostname)

	cfg, err := config.Load(filepath.Join(dir, "data"))
	if err != nil {
		t.Fatal(err)
	}
	cfg.DNSServerIPv4 = "198.51.100.7"
	cfg.CaddyRootConfig = filepath.Join(dir, "Caddyfile")
	cfg.PostgreSQLGatewayCertificateFile = filepath.Join(dir, "server.crt")
	cfg.PostgreSQLGatewayKeyFile = filepath.Join(dir, "server.key")
	image := trustingGatewayImage(t, dir, cfg.PostgreSQLGatewayImage)

	client, err := docker.NewClient(ctx)
	if err != nil {
		t.Fatalf("docker is required: %v", err)
	}
	db, err := database.OpenSQLite(ctx, filepath.Join(dir, "hostforge.db"))
	if err != nil {
		t.Fatal(err)
	}
	store := repository.New(db)
	sealer, err := envcrypt.NewFromBase64Key(base64.StdEncoding.EncodeToString(make([]byte, 32)))
	if err != nil {
		t.Fatal(err)
	}
	app, err := store.CreateApplication(ctx, "Gateway E2E", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := store.ListApplicationEnvironments(ctx, app.ID)
	if err != nil {
		t.Fatal(err)
	}
	created, err := services.PrepareManagedDatabase(ctx, store, sealer, services.CreateManagedDatabaseInput{
		ApplicationID: app.ID, Name: "orders", Engine: "postgresql", Version: "18",
		EnvironmentIDs: []string{environments[0].ID}, ResourcePreset: "development", Actor: "e2e",
	})
	if err != nil {
		t.Fatal(err)
	}
	instance := created.Instances[0]

	log := slog.New(slog.NewTextHandler(os.Stdout, nil))
	databaseJobs, err := workers.New(workers.Config{Log: log, Store: store, Concurrency: 1, PollInterval: 100 * time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	if err := databaseJobs.Register(services.NewDatabaseOperationHandlers(log, store, sealer, client, cfg.DataDir, 1<<30, cfg, nil)...); err != nil {
		t.Fatal(err)
	}
	if err := databaseJobs.Start(ctx); err != nil {
		t.Fatal(err)
	}
	gatewayJobs := services.StartDatabaseGatewayOperationLoop(ctx, log, cfg, store, sealer, client, nil)
	t.Cleanup(func() {
		cancel()
		_ = databaseJobs.Wait(context.Background())
		gatewayJobs.Wait()
		_ = exec.Command("docker", "rm", "-fv", "hostforge-db-"+instance.ID[:12]).Run()
		if endpoint, err := store.GetDatabaseGatewayEndpoint(context.Background(), "postgresql"); err == nil && endpoint.DockerContainerID != "" {
			_ = exec.Command("docker", "rm", "-f", endpoint.DockerContainerID).Run()
		}
		_ = exec.Command("docker", "volume", "rm", instance.VolumeName).Run()
		if route, err := store.GetDatabaseGatewayRouteByInstance(context.Background(), instance.ID); err == nil {
			_ = exec.Command("docker", "network", "rm", route.LinkNetworkName).Run()
		}
		_ = exec.Command("docker", "network", "rm", docker.EnvironmentNetworkName(environments[0].ID), "hostforge-database-gateway-postgresql-ingress").Run()
		_ = client.Close()
		_ = db.Close()
	})
	waitUntil(t, "the database", func() error {
		current, err := store.GetDatabaseInstance(ctx, instance.ID)
		if err == nil && current.Status != "healthy" {
			err = fmt.Errorf("database is %s: %s", current.Status, current.HealthMessage)
		}
		return err
	})

	open := func(port int) repository.DatabaseExternalConnection {
		t.Helper()
		if _, err := store.EnsureDatabaseGatewayEndpoint(ctx, "postgresql", hostname, port, image, cfg.PostgreSQLGatewayVersion); err != nil {
			t.Fatal(err)
		}
		connection, _, err := store.CreateDatabaseExternalConnection(ctx, instance.ID, repository.CreateExternalConnectionInput{
			Name: "e2e " + strconv.Itoa(port), PermissionProfile: "migration", CIDRs: []string{"0.0.0.0/0", "::/0"}, ConfirmOpenAccess: true, Actor: "e2e",
		})
		if err != nil {
			t.Fatal(err)
		}
		return connection
	}
	becomes := func(id, want string) repository.DatabaseExternalConnection {
		t.Helper()
		var connection repository.DatabaseExternalConnection
		waitUntil(t, "outside access to be "+want, func() (err error) {
			connection, err = store.GetDatabaseExternalConnection(ctx, id)
			if err == nil && connection.Status == "failed" && want != "failed" {
				t.Fatalf("outside access failed: %s %s", connection.LastErrorCode, connection.LastErrorMessage)
			}
			if err == nil && connection.Status != want {
				err = fmt.Errorf("it is %s: %s %s", connection.Status, connection.LastErrorCode, connection.LastErrorMessage)
			}
			return err
		})
		return connection
	}
	turnOff := func(id string) {
		t.Helper()
		if _, err := store.QueueDatabaseExternalConnectionAction(ctx, id, "revoke", 0, "e2e"); err != nil {
			t.Fatal(err)
		}
		becomes(id, "revoked")
		waitUntil(t, "the gateway to go away", func() error {
			endpoint, err := store.GetDatabaseGatewayEndpoint(ctx, "postgresql")
			if err == nil && (endpoint.DesiredStatus != "absent" || endpoint.DockerContainerID != "") {
				err = fmt.Errorf("gateway is %s", endpoint.DesiredStatus)
			}
			return err
		})
	}

	// Another program has the port. It must fail with a reason, and turning it
	// off must work, so that a person can pick another port.
	busy, err := net.Listen("tcp", ":0")
	if err != nil {
		t.Fatal(err)
	}
	refused := open(busy.Addr().(*net.TCPAddr).Port)
	if got := becomes(refused.ID, "failed"); got.LastErrorCode != "database_gateway_port_occupied" {
		t.Fatalf("reason = %q", got.LastErrorCode)
	}
	turnOff(refused.ID)
	_ = busy.Close()

	port := freePort(t)
	connection := becomes(open(port).ID, "active")
	credentials, err := store.ListDatabaseExternalCredentials(ctx, connection.ID, true)
	if err != nil || len(credentials) != 1 {
		t.Fatalf("credentials=%d err=%v", len(credentials), err)
	}
	password, err := sealer.Open(credentials[0].PasswordCT)
	if err != nil {
		t.Fatal(err)
	}
	route, err := store.GetDatabaseGatewayRoute(ctx, connection.RouteID)
	if err != nil {
		t.Fatal(err)
	}
	signIn := func(password string) (string, error) {
		out, err := exec.Command("docker", "run", "--rm", "--network", "host", "-e", "PGPASSWORD="+password, "-e", "PGHOSTADDR=127.0.0.1", "--entrypoint", "psql", image,
			fmt.Sprintf("postgresql://%s@%s:%d/%s?sslmode=verify-full&sslrootcert=system", credentials[0].RoleName, hostname, port, route.RouteAlias), "-tAc", "SELECT 41+1").CombinedOutput()
		return strings.TrimSpace(string(out)), err
	}
	if out, err := signIn(string(password)); err != nil || out != "42" {
		t.Fatalf("sign in from outside: %q, %v", out, err)
	}
	if out, err := signIn("wrong"); err == nil {
		t.Fatalf("a wrong password must not sign in: %q", out)
	}

	turnOff(connection.ID)
	if listener, err := net.Listen("tcp", ":"+strconv.Itoa(port)); err != nil {
		t.Fatalf("the port is still open: %v", err)
	} else {
		_ = listener.Close()
	}
}

func waitUntil(t *testing.T, what string, check func() error) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Minute)
	for {
		err := check()
		if err == nil {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("waited for %s: %v", what, err)
		}
		time.Sleep(200 * time.Millisecond)
	}
}

func writeTestCertificate(t *testing.T, dir, hostname string) {
	t.Helper()
	newKey := func() *ecdsa.PrivateKey {
		key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			t.Fatal(err)
		}
		return key
	}
	write := func(name, kind string, der []byte, err error) {
		if err == nil {
			err = os.WriteFile(filepath.Join(dir, name), pem.EncodeToMemory(&pem.Block{Type: kind, Bytes: der}), 0o600)
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	authorityKey, key := newKey(), newKey()
	valid := x509.Certificate{SerialNumber: big.NewInt(1), NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(24 * time.Hour)}
	authority := valid
	authority.Subject = pkix.Name{CommonName: "HostForge E2E"}
	authority.IsCA, authority.BasicConstraintsValid, authority.KeyUsage = true, true, x509.KeyUsageCertSign
	leaf := valid
	leaf.SerialNumber, leaf.DNSNames = big.NewInt(2), []string{hostname}
	leaf.ExtKeyUsage = []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}
	der, err := x509.CreateCertificate(rand.Reader, &authority, &authority, authorityKey.Public(), authorityKey)
	write("ca.crt", "CERTIFICATE", der, err)
	der, err = x509.CreateCertificate(rand.Reader, &leaf, &authority, key.Public(), authorityKey)
	write("server.crt", "CERTIFICATE", der, err)
	der, err = x509.MarshalECPrivateKey(key)
	write("server.key", "EC PRIVATE KEY", der, err)
}

// trustingGatewayImage adds the test authority to the shipped image. HostForge
// only runs a gateway by digest, and an image gets one from a registry.
func trustingGatewayImage(t *testing.T, dir, base string) string {
	t.Helper()
	run := func(args ...string) string {
		out, err := exec.Command("docker", args...).CombinedOutput()
		if err != nil {
			t.Fatalf("docker %s: %v\n%s", args[0], err, out)
		}
		return strings.TrimSpace(string(out))
	}
	port := freePort(t)
	registry := run("run", "-d", "-p", fmt.Sprintf("127.0.0.1:%d:5000", port), "registry:2")
	registry = registry[strings.LastIndex(registry, "\n")+1:]
	t.Cleanup(func() { _ = exec.Command("docker", "rm", "-fv", registry).Run() })

	build := filepath.Join(dir, "image")
	if err := os.Mkdir(build, 0o700); err != nil {
		t.Fatal(err)
	}
	authority, err := os.ReadFile(filepath.Join(dir, "ca.crt"))
	if err != nil {
		t.Fatal(err)
	}
	dockerfile := "FROM " + base + "\nUSER 0\nCOPY ca.crt /etc/pki/ca-trust/source/anchors/\nRUN update-ca-trust\nUSER 1001:1001\n"
	for name, content := range map[string][]byte{"ca.crt": authority, "Dockerfile": []byte(dockerfile)} {
		if err := os.WriteFile(filepath.Join(build, name), content, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	tag := fmt.Sprintf("localhost:%d/gateway:e2e", port)
	run("build", "-q", "-t", tag, build)
	t.Cleanup(func() { _ = exec.Command("docker", "rmi", tag).Run() })
	eventually(t, "the test registry", func() error {
		out, err := exec.Command("docker", "push", "-q", tag).CombinedOutput()
		if err != nil {
			err = fmt.Errorf("%w: %s", err, out)
		}
		return err
	})
	return run("image", "inspect", "-f", "{{index .RepoDigests 0}}", tag)
}
