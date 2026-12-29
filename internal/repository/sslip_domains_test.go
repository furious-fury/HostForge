package repository

import (
	"context"
	"regexp"
	"strings"
	"testing"

	"github.com/furious-fury/HostForge/internal/models"
)

const testSslipDomain = "198-51-100-7.sslip.io"

func TestPlatformLabel(t *testing.T) {
	for _, test := range []struct{ service, application, slug, kind, want string }{
		{"web", "My Shop", "production", "production", "web-my-shop"},
		{"web", "My Shop", "staging", "staging", "web-my-shop-staging"},
		{" API_v2 ", "Café!", "production", "production", "api-v2-caf"},
		{"web", "2", "production", "production", "web-2"},
		// sslip.io would send these to 1.2.3.4.
		{"web", "1.2.3.4", "production", "production", "app"},
		{"1-2", "3-4", "production", "production", "app"},
		{"日本", "語", "production", "production", "app"},
		{strings.Repeat("a", 57), "shop", "production", "production", strings.Repeat("a", 57)},
	} {
		if got := platformLabel(test.service, test.application, test.slug, test.kind); got != test.want {
			t.Errorf("platformLabel(%q, %q, %q) = %q, want %q", test.service, test.application, test.slug, got, test.want)
		}
	}
}

// seedSslipService creates a service and its generated production address.
func seedSslipService(t *testing.T, store *Store, applicationName string) (Service, ServiceDomain) {
	t.Helper()
	ctx := context.Background()
	app, err := store.CreateApplication(ctx, applicationName, "")
	if err != nil {
		t.Fatal(err)
	}
	service, err := store.CreateService(ctx, CreateServiceInput{ApplicationID: app.ID, Name: "web", RepoURL: "https://github.com/acme/web.git", InternalPort: 3000})
	if err != nil {
		t.Fatal(err)
	}
	environments, err := store.ListApplicationEnvironments(ctx, app.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, environment := range environments {
		if environment.Kind != "production" {
			continue
		}
		domain, created, err := store.EnsurePlatformServiceDomain(ctx, testSslipDomain, app.ID, environment.ID, service.ID)
		if err != nil || !created {
			t.Fatalf("created=%v err=%v", created, err)
		}
		return service, domain
	}
	t.Fatal("no production environment")
	return Service{}, ServiceDomain{}
}

func reloadDomain(t *testing.T, store *Store, domain ServiceDomain) ServiceDomain {
	t.Helper()
	current, err := store.GetServiceDomain(context.Background(), domain.ApplicationID, domain.EnvironmentID, domain.ID)
	if err != nil {
		t.Fatal(err)
	}
	return current
}

func TestSslipAddressIsTheDefault(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	service, domain := seedSslipService(t, store, "Shop")
	if domain.DomainName != "web-shop."+testSslipDomain || domain.Kind != "platform" {
		t.Fatalf("unexpected address: %+v", domain)
	}

	again, created, err := store.EnsurePlatformServiceDomain(ctx, testSslipDomain, domain.ApplicationID, domain.EnvironmentID, service.ID)
	if err != nil || created || again.DomainName != domain.DomainName {
		t.Fatalf("address changed: created=%v err=%v domain=%+v", created, err, again)
	}

	_, namesake := seedSslipService(t, store, "Shop")
	if !regexp.MustCompile(`^web-shop-[0-9a-f]{4}\.198-51-100-7\.sslip\.io$`).MatchString(namesake.DomainName) {
		t.Fatalf("second application with the same name got %q", namesake.DomainName)
	}
}

func TestSslipAddressURLFollowsTheCertificate(t *testing.T) {
	store := newTestStore(t)
	_, domain := seedSslipService(t, store, "Shop")
	if domain.URL != "http://"+domain.DomainName {
		t.Fatalf("URL without a certificate = %q", domain.URL)
	}
	if err := store.UpdateDomainSSLStatus(context.Background(), domain.ID, models.SSLStatusActive); err != nil {
		t.Fatal(err)
	}
	if got := reloadDomain(t, store, domain).URL; got != "https://"+domain.DomainName {
		t.Fatalf("URL with a certificate = %q", got)
	}
	custom, err := store.CreateServiceDomain(context.Background(), domain.ApplicationID, domain.EnvironmentID, domain.ServiceID, "shop.example.com")
	if err != nil {
		t.Fatal(err)
	}
	if custom.URL != "https://shop.example.com" {
		t.Fatalf("custom domain URL = %q", custom.URL)
	}
}

func TestOnboardingMovesSslipAddresses(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	_, shop := seedSslipService(t, store, "Shop")
	_, blog := seedSslipService(t, store, "Blog")
	// A custom domain already holds the name the blog address would move to.
	if _, err := store.CreateServiceDomain(ctx, shop.ApplicationID, shop.EnvironmentID, shop.ServiceID, "web-blog.forge.example.com"); err != nil {
		t.Fatal(err)
	}
	if err := store.UpdateDomainSSLStatus(ctx, shop.ID, models.SSLStatusActive); err != nil {
		t.Fatal(err)
	}
	if err := store.MarkGitHubAppComplete(ctx); err != nil {
		t.Fatal(err)
	}
	if err := store.CompleteOnboarding(ctx, "forge.example.com"); err != nil {
		t.Fatal(err)
	}

	moved := reloadDomain(t, store, shop)
	if moved.DomainName != "web-shop.forge.example.com" || moved.SSLStatus != models.SSLStatusPending {
		t.Fatalf("shop address after onboarding: %+v", moved)
	}
	replaced, created, err := store.EnsurePlatformServiceDomain(ctx, testSslipDomain, blog.ApplicationID, blog.EnvironmentID, blog.ServiceID)
	if err != nil || !created || !regexp.MustCompile(`^web-blog-[0-9a-f]{4}\.forge\.example\.com$`).MatchString(replaced.DomainName) {
		t.Fatalf("blog address after onboarding: created=%v err=%v domain=%+v", created, err, replaced)
	}
	// Refuses to run when any generated address is outside the current domain.
	if err := store.UpdatePlatformDomain(ctx, "forge.example.com", "host.example.net"); err != nil {
		t.Fatal(err)
	}
}

func TestMoveSslipServiceDomains(t *testing.T) {
	store := newTestStore(t)
	ctx := context.Background()
	_, domain := seedSslipService(t, store, "Shop")
	for _, step := range []struct {
		to, want string
		moved    int
	}{
		{testSslipDomain, "web-shop.198-51-100-7.sslip.io", 0},
		{"", "web-shop.198-51-100-7.sslip.io", 0},
		{"203-0-113-9.sslip.io", "web-shop.203-0-113-9.sslip.io", 1},
	} {
		moved, err := store.MoveSslipServiceDomains(ctx, step.to)
		if err != nil || moved != step.moved {
			t.Fatalf("move to %q: moved=%d err=%v", step.to, moved, err)
		}
		if got := reloadDomain(t, store, domain).DomainName; got != step.want {
			t.Fatalf("after moving to %q: %q, want %q", step.to, got, step.want)
		}
	}

	// The operator may register an sslip.io name as the platform domain. That
	// choice is theirs to change.
	if err := store.MarkGitHubAppComplete(ctx); err != nil {
		t.Fatal(err)
	}
	if err := store.CompleteOnboarding(ctx, "203-0-113-9.sslip.io"); err != nil {
		t.Fatal(err)
	}
	if moved, err := store.MoveSslipServiceDomains(ctx, testSslipDomain); err != nil || moved != 0 {
		t.Fatalf("moved %d registered addresses, err=%v", moved, err)
	}
}
