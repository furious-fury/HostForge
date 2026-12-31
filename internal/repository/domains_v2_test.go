package repository

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/furious-fury/HostForge/internal/models"
)

func TestEnsurePlatformServiceDomainIsStableAndCustomDomainsRemainPreferred(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	if err := store.MarkGitHubAppComplete(ctx); err != nil {
		t.Fatal(err)
	}
	if err := store.CompleteOnboarding(ctx, "forge.example.com"); err != nil {
		t.Fatal(err)
	}
	app, err := store.CreateApplication(ctx, "Share URLs", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := store.ListApplicationEnvironments(ctx, app.ID)
	if err != nil {
		t.Fatal(err)
	}
	service, err := store.CreateService(ctx, CreateServiceInput{ApplicationID: app.ID, Name: "web", RepoURL: "https://github.com/acme/web.git", InternalPort: 3000})
	if err != nil {
		t.Fatal(err)
	}
	generated, created, err := store.EnsurePlatformServiceDomain(ctx, "", app.ID, environments[0].ID, service.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !created || generated.Kind != "platform" || !strings.HasSuffix(generated.DomainName, ".forge.example.com") {
		t.Fatalf("unexpected generated domain: created=%v domain=%+v", created, generated)
	}
	reused, created, err := store.EnsurePlatformServiceDomain(ctx, "", app.ID, environments[0].ID, service.ID)
	if err != nil {
		t.Fatal(err)
	}
	if created || reused.ID != generated.ID || reused.DomainName != generated.DomainName {
		t.Fatalf("platform domain was not stable: first=%+v second=%+v", generated, reused)
	}
	custom, err := store.CreateServiceDomain(ctx, app.ID, environments[0].ID, service.ID, "app.customer.example")
	if err != nil {
		t.Fatal(err)
	}
	domains, err := store.ListServiceDomains(ctx, app.ID, environments[0].ID, service.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(domains) != 2 || domains[0].ID != custom.ID || domains[1].ID != generated.ID {
		t.Fatalf("custom domain should be preferred: %+v", domains)
	}
	if err := store.UpdatePlatformDomain(ctx, "forge.example.com", "host.example.net"); err != nil {
		t.Fatal(err)
	}
	moved, err := store.GetServiceDomain(ctx, app.ID, environments[0].ID, generated.ID)
	if err != nil {
		t.Fatal(err)
	}
	oldLabel := strings.TrimSuffix(generated.DomainName, ".forge.example.com")
	if moved.DomainName != oldLabel+".host.example.net" {
		t.Fatalf("managed label was not preserved: before=%s after=%s", generated.DomainName, moved.DomainName)
	}
	customAfterMove, err := store.GetServiceDomain(ctx, app.ID, environments[0].ID, custom.ID)
	if err != nil {
		t.Fatal(err)
	}
	if customAfterMove.DomainName != custom.DomainName {
		t.Fatalf("custom domain changed during platform move: %+v", customAfterMove)
	}
	if err := store.DeleteServiceDomain(ctx, app.ID, environments[0].ID, moved.ID); err != ErrManagedDomain {
		t.Fatalf("managed domain deletion error=%v", err)
	}
}

func TestServiceDomainsFollowEnvironmentActiveRelease(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	app, err := store.CreateApplication(ctx, "Routes", "")
	if err != nil {
		t.Fatal(err)
	}
	envs, err := store.ListApplicationEnvironments(ctx, app.ID)
	if err != nil {
		t.Fatal(err)
	}
	service, err := store.CreateService(ctx, CreateServiceInput{ApplicationID: app.ID, Name: "web", RepoURL: "https://github.com/acme/web.git", InternalPort: 3000})
	if err != nil {
		t.Fatal(err)
	}
	wantPorts := map[string]int{}
	for index, env := range envs {
		deployment, err := store.CreateServiceDeployment(ctx, CreateServiceDeploymentInput{ServiceID: service.ID, EnvironmentID: env.ID})
		if err != nil {
			t.Fatal(err)
		}
		if err := store.UpdateDeploymentStatus(ctx, deployment.ID, models.DeploymentSuccess, ""); err != nil {
			t.Fatal(err)
		}
		port := 18080 + index
		if _, err := store.AttachContainer(ctx, AttachContainerInput{DeploymentID: deployment.ID, DockerContainerID: "container-" + env.Slug, InternalPort: 3000, HostPort: port}); err != nil {
			t.Fatal(err)
		}
		if err := store.ActivateServiceDeployment(ctx, service.ID, env.ID, deployment.ID); err != nil {
			t.Fatal(err)
		}
		domain, err := store.CreateServiceDomain(ctx, app.ID, env.ID, service.ID, env.Slug+".example.com")
		if err != nil {
			t.Fatal(err)
		}
		wantPorts[domain.DomainName] = port
	}
	routes, err := store.ListDomainRoutes(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(routes) != 2 {
		t.Fatalf("expected two routes, got %d", len(routes))
	}
	for _, route := range routes {
		if route.HostPort != wantPorts[route.DomainName] {
			t.Fatalf("domain %s used port %d, want %d", route.DomainName, route.HostPort, wantPorts[route.DomainName])
		}
	}
}

func TestUpdateServiceDomainCanRetargetWithinEnvironment(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	app, err := store.CreateApplication(ctx, "Retarget", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := store.ListApplicationEnvironments(ctx, app.ID)
	if err != nil {
		t.Fatal(err)
	}
	first, err := store.CreateService(ctx, CreateServiceInput{ApplicationID: app.ID, Name: "web", RepoURL: "https://github.com/acme/web.git", InternalPort: 3000})
	if err != nil {
		t.Fatal(err)
	}
	second, err := store.CreateService(ctx, CreateServiceInput{ApplicationID: app.ID, Name: "api", RepoURL: "https://github.com/acme/api.git", InternalPort: 8080})
	if err != nil {
		t.Fatal(err)
	}
	domain, err := store.CreateServiceDomain(ctx, app.ID, environments[0].ID, first.ID, "app.example.com")
	if err != nil {
		t.Fatal(err)
	}

	updated, err := store.UpdateServiceDomain(ctx, app.ID, environments[0].ID, domain.ID, "api.example.com", second.ID)
	if err != nil {
		t.Fatal(err)
	}
	if updated.DomainName != "api.example.com" || updated.ServiceID != second.ID {
		t.Fatalf("unexpected retargeted domain: %+v", updated)
	}
}

func TestUpdateServiceDomainRejectsServiceOutsideApplication(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	app, err := store.CreateApplication(ctx, "Primary", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := store.ListApplicationEnvironments(ctx, app.ID)
	if err != nil {
		t.Fatal(err)
	}
	service, err := store.CreateService(ctx, CreateServiceInput{ApplicationID: app.ID, Name: "web", RepoURL: "https://github.com/acme/web.git", InternalPort: 3000})
	if err != nil {
		t.Fatal(err)
	}
	domain, err := store.CreateServiceDomain(ctx, app.ID, environments[0].ID, service.ID, "app.example.com")
	if err != nil {
		t.Fatal(err)
	}
	otherApp, err := store.CreateApplication(ctx, "Other", "")
	if err != nil {
		t.Fatal(err)
	}
	otherService, err := store.CreateService(ctx, CreateServiceInput{ApplicationID: otherApp.ID, Name: "api", RepoURL: "https://github.com/acme/api.git", InternalPort: 8080})
	if err != nil {
		t.Fatal(err)
	}

	if _, err := store.UpdateServiceDomain(ctx, app.ID, environments[0].ID, domain.ID, domain.DomainName, otherService.ID); err != ErrEnvironmentNotFound {
		t.Fatalf("expected ErrEnvironmentNotFound, got %v", err)
	}
}

func TestRestoreServiceDomainPreservesRecord(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	app, err := store.CreateApplication(ctx, "Restore", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := store.ListApplicationEnvironments(ctx, app.ID)
	if err != nil {
		t.Fatal(err)
	}
	service, err := store.CreateService(ctx, CreateServiceInput{ApplicationID: app.ID, Name: "web", RepoURL: "https://github.com/acme/web.git", InternalPort: 3000})
	if err != nil {
		t.Fatal(err)
	}
	domain, err := store.CreateServiceDomain(ctx, app.ID, environments[0].ID, service.ID, "restore.example.com")
	if err != nil {
		t.Fatal(err)
	}
	if err := store.DeleteServiceDomain(ctx, app.ID, environments[0].ID, domain.ID); err != nil {
		t.Fatal(err)
	}
	if err := store.RestoreServiceDomain(ctx, domain); err != nil {
		t.Fatal(err)
	}
	restored, err := store.GetServiceDomain(ctx, app.ID, environments[0].ID, domain.ID)
	if err != nil {
		t.Fatal(err)
	}
	if restored != domain {
		t.Fatalf("restored domain changed: got=%+v want=%+v", restored, domain)
	}
}

// definitionStamp reads domains.definition_updated_at, which ServiceDomain
// deliberately does not carry: it is reconciler bookkeeping, not part of the
// API response.
func definitionStamp(t *testing.T, store *Store, domainID string) string {
	t.Helper()
	var stamp string
	if err := store.db.QueryRowContext(context.Background(), `SELECT definition_updated_at FROM domains WHERE id=?`, domainID).Scan(&stamp); err != nil {
		t.Fatal(err)
	}
	return stamp
}

// definition_updated_at exists so the Caddy reconciler can tell "an operator
// changed this domain" from "the reconciler wrote this row" (ADR-0002 §19.3,
// migration 0030). Every bookkeeping write has to leave it alone: the moment
// one of them moves it, culprit selection collapses back to blaming whichever
// domain sorts first by name. See internal/reconcile/caddy.worstOffender.
func TestPublishBookkeepingDoesNotMoveTheDefinitionTimestamp(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	app, err := store.CreateApplication(ctx, "Definition stamp", "")
	if err != nil {
		t.Fatal(err)
	}
	environments, err := store.ListApplicationEnvironments(ctx, app.ID)
	if err != nil {
		t.Fatal(err)
	}
	env := environments[0]
	service, err := store.CreateService(ctx, CreateServiceInput{ApplicationID: app.ID, Name: "web", RepoURL: "https://github.com/acme/web.git", InternalPort: 3000})
	if err != nil {
		t.Fatal(err)
	}
	domain, err := store.CreateServiceDomain(ctx, app.ID, env.ID, service.ID, "app.customer.example")
	if err != nil {
		t.Fatal(err)
	}

	before := definitionStamp(t, store, domain.ID)
	if before == "" {
		t.Fatal("creating a domain should have stamped definition_updated_at")
	}

	for name, write := range map[string]func() error{
		"SetDomainsPublishState": func() error {
			return store.SetDomainsPublishState(ctx, []string{domain.ID}, models.PublishStatePublished)
		},
		"SetDomainPublishState": func() error {
			return store.SetDomainPublishState(ctx, domain.ID, models.PublishStateInvalid, "parse error")
		},
		"UpdateDomainSSLStatus":       func() error { return store.UpdateDomainSSLStatus(ctx, domain.ID, models.SSLStatusActive) },
		"UpdateDomainCertObservation": func() error { return store.UpdateDomainCertObservation(ctx, domain.ID, "issued", time.Now()) },
	} {
		if err := write(); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if got := definitionStamp(t, store, domain.ID); got != before {
			t.Fatalf("%s moved definition_updated_at: %q -> %q", name, before, got)
		}
	}

	// Renaming the domain is a definition change, and the one that readmits a
	// quarantined domain to the fleet -- it must move. The clock of Windows
	// moves in steps of half a millisecond, so wait for the next one.
	time.Sleep(2 * time.Millisecond)
	if _, err := store.UpdateServiceDomain(ctx, app.ID, env.ID, domain.ID, "renamed.customer.example", service.ID); err != nil {
		t.Fatal(err)
	}
	if got := definitionStamp(t, store, domain.ID); got == before {
		t.Fatalf("renaming the domain left definition_updated_at at %q", got)
	}
}
