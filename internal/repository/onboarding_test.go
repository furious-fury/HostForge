package repository

import (
	"context"
	"testing"
	"time"
)

func TestOnboardingStateTransitions(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	ctx := context.Background()
	state, err := store.GetOnboardingState(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if state.GitHubAppComplete || state.BootstrapComplete {
		t.Fatalf("unexpected initial state: %+v", state)
	}
	if err := store.UseFreeAddress(ctx); err != nil {
		t.Fatal(err)
	}
	if err := store.RecordWebhook(ctx); err != nil {
		t.Fatal(err)
	}
	state, err = store.GetOnboardingState(ctx)
	if err != nil || !state.FreeAddress || state.AddressChangedAt.IsZero() || state.WebhookReceivedAt.IsZero() || !state.SetupFinishedAt.IsZero() {
		t.Fatalf("state on the free address=%+v err=%v", state, err)
	}
	// Choosing the same address again changes nothing.
	if err := store.UseFreeAddress(ctx); err != nil {
		t.Fatal(err)
	}
	if state, err = store.GetOnboardingState(ctx); err != nil || state.WebhookReceivedAt.IsZero() {
		t.Fatalf("the second choice forgot the webhook: %+v err=%v", state, err)
	}
	// GitHub can come later than the address.
	if err := store.CompleteOnboarding(ctx, "forge.example.com"); err != nil {
		t.Fatal(err)
	}
	state, err = store.GetOnboardingState(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if state.GitHubAppComplete || !state.PermanentIngressComplete || !state.BootstrapComplete || state.PlatformDomain != "forge.example.com" {
		t.Fatalf("unexpected completed state: %+v", state)
	}
	if state.FreeAddress || !state.WebhookReceivedAt.IsZero() {
		t.Fatalf("the old address left traces: %+v", state)
	}
	if err := store.UseFreeAddress(ctx); err != nil {
		t.Fatal(err)
	}
	if state, err = store.GetOnboardingState(ctx); err != nil || state.FreeAddress {
		t.Fatalf("the free address came back beside an own domain: %+v err=%v", state, err)
	}
}

func TestOnboardingRecognizesExistingGitHubApp(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	ctx := context.Background()
	now := time.Now().UTC().Format(time.RFC3339)
	if _, err := store.db.ExecContext(ctx, `
		INSERT INTO github_app(id,app_id,slug,html_url,client_id,client_secret_ct,private_key_ct,webhook_secret_ct,created_at,updated_at)
		VALUES(1,42,'hostforge-test','https://github.com/apps/hostforge-test','client',X'01',X'02',X'03',?,?)`,
		now, now); err != nil {
		t.Fatal(err)
	}

	state, err := store.GetOnboardingState(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !state.GitHubAppComplete {
		t.Fatal("existing GitHub App should satisfy onboarding even when the legacy flag is stale")
	}
	if err := store.CompleteOnboarding(ctx, "forge.example.com"); err != nil {
		t.Fatal(err)
	}
}

func TestTheFirstLiveAppEndsTheSetup(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	ctx := context.Background()
	service, domain := seedSslipService(t, store, "Shop")
	deployment, err := store.CreateServiceDeployment(ctx, CreateServiceDeploymentInput{ServiceID: service.ID, EnvironmentID: domain.EnvironmentID})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.ActivateServiceDeployment(ctx, service.ID, domain.EnvironmentID, deployment.ID); err != nil {
		t.Fatal(err)
	}
	state, err := store.GetOnboardingState(ctx)
	if err != nil || state.SetupFinishedAt.IsZero() {
		t.Fatalf("state=%+v err=%v", state, err)
	}
}

// The dashboard itself lives at "hostforge" under sslip.io. Characters outside
// a-z drop out of a label, so an app can come out with that same name.
func TestAnAppNeverGetsTheNameOfTheDashboard(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	ctx := context.Background()
	app, err := store.CreateApplication(ctx, "店", "")
	if err != nil {
		t.Fatal(err)
	}
	service, err := store.CreateService(ctx, CreateServiceInput{ApplicationID: app.ID, Name: "hostforge", RepoURL: "https://github.com/acme/web.git", InternalPort: 3000})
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
		domain, _, err := store.EnsurePlatformServiceDomain(ctx, testSslipDomain, app.ID, environment.ID, service.ID)
		if err != nil || domain.DomainName == "hostforge."+testSslipDomain || domain.DomainName == "" {
			t.Fatalf("address=%q err=%v", domain.DomainName, err)
		}
	}
}
