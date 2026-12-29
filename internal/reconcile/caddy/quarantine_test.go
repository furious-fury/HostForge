package caddy

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/database"
	"github.com/furious-fury/HostForge/internal/models"
	"github.com/furious-fury/HostForge/internal/repository"
)

// newQuarantineTestReconciler builds a Reconciler against a real SQLite
// store and a scripted caddy binary whose validate/reload calls read back
// the rendered config and fail only when it contains one of badDomains --
// letting a test control which domain(s) the fleet render rejects, rather
// than only whether it succeeds at all.
//
// rejectGate is a file that exists on return: while it is there the stub
// rejects badDomains, and removing it makes the stub accept every render.
// That is how a test moves a domain from valid to rejected between passes
// without touching the domain's own row, which would change the very
// timestamps the test is measuring.
func newQuarantineTestReconciler(t *testing.T, badDomains ...string) (r *Reconciler, store *repository.Store, rejectGate string) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("test uses a POSIX shell stub for the caddy binary")
	}

	dbPath := filepath.Join(t.TempDir(), "hostforge.sqlite")
	db, err := database.OpenSQLite(context.Background(), dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	store = repository.New(db)

	dir := t.TempDir()
	bin := filepath.Join(dir, "caddy")
	rejectGate = filepath.Join(dir, "reject-gate")
	if err := os.WriteFile(rejectGate, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	var checks []string
	for _, domain := range badDomains {
		checks = append(checks, `  if grep -q "`+domain+`" $files 2>/dev/null; then echo "parse error near `+domain+`" >&2; exit 1; fi`)
	}
	// Sync validates the *root* Caddyfile, which holds nothing but an
	// import of the generated snippet. Real `caddy validate` follows that
	// import; grep does not, so the stub resolves it the same way -- without
	// this it would never see a domain name at all and every render would
	// validate, which is exactly the false green this suite exists to catch.
	script := "#!/bin/sh\n" +
		"prev=\"\"\n" +
		"for a; do\n  if [ \"$prev\" = \"--config\" ]; then cfg=\"$a\"; fi\n  prev=\"$a\"\ndone\n" +
		"if [ -z \"$cfg\" ]; then exit 0; fi\n" +
		"files=\"$cfg\"\n" +
		"for f in $(awk '/^[[:space:]]*import[[:space:]]/ { print $2 }' \"$cfg\" 2>/dev/null); do\n" +
		"  files=\"$files $f\"\n" +
		"done\n" +
		"if [ -f \"" + rejectGate + "\" ]; then\n" +
		strings.Join(checks, "\n") + "\n" +
		"fi\n" +
		"exit 0\n"
	if err := os.WriteFile(bin, []byte(script), 0o750); err != nil {
		t.Fatal(err)
	}

	cfg := &config.Config{
		CaddyBin:           bin,
		CaddyGeneratedPath: filepath.Join(dir, "hostforge.caddy"),
		CaddyRootConfig:    filepath.Join(dir, "Caddyfile"),
	}
	if err := os.WriteFile(cfg.CaddyRootConfig, []byte("import "+cfg.CaddyGeneratedPath+"\n"), 0o640); err != nil {
		t.Fatal(err)
	}
	return New(discardLog(), cfg, store), store, rejectGate
}

// seedFleet creates the one application and environment a quarantine test's
// domains share. Sharing matters: Reconcile renders every routable domain
// in the database as one config, so domains spread across applications
// would still land in one render -- but the repository reads a domain back
// by (application, environment, domain) triple, so a test that mixed them
// could not look its own rows up again.
func seedFleet(t *testing.T, store *repository.Store) (applicationID, environmentID string) {
	t.Helper()
	ctx := context.Background()
	app, err := store.CreateApplication(ctx, "Quarantine", "")
	if err != nil {
		t.Fatal(err)
	}
	envs, err := store.ListApplicationEnvironments(ctx, app.ID)
	if err != nil {
		t.Fatal(err)
	}
	return app.ID, envs[0].ID
}

// seedRoutableDomain adds one service with a running container and one
// custom domain pointed at it to an existing fleet. Call order fixes
// culprit-selection order: domains.definition_updated_at carries
// nanoseconds, so successive calls are distinguishable without a sleep.
func seedRoutableDomain(t *testing.T, store *repository.Store, applicationID, environmentID, hostname string) (domainID string) {
	t.Helper()
	ctx := context.Background()
	service, err := store.CreateService(ctx, repository.CreateServiceInput{ApplicationID: applicationID, Name: "svc-" + hostname, RepoURL: "https://github.com/acme/" + hostname + ".git", InternalPort: 3000})
	if err != nil {
		t.Fatal(err)
	}
	deployment, err := store.CreateServiceDeployment(ctx, repository.CreateServiceDeploymentInput{ServiceID: service.ID, EnvironmentID: environmentID})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.UpdateDeploymentStatus(ctx, deployment.ID, models.DeploymentSuccess, ""); err != nil {
		t.Fatal(err)
	}
	if _, err := store.AttachContainer(ctx, repository.AttachContainerInput{DeploymentID: deployment.ID, DockerContainerID: "container-" + hostname, InternalPort: 3000, HostPort: 18080}); err != nil {
		t.Fatal(err)
	}
	if err := store.ActivateServiceDeployment(ctx, service.ID, environmentID, deployment.ID); err != nil {
		t.Fatal(err)
	}
	domain, err := store.CreateServiceDomain(ctx, applicationID, environmentID, service.ID, hostname)
	if err != nil {
		t.Fatal(err)
	}
	return domain.ID
}

func domainByID(t *testing.T, store *repository.Store, appID, envID, domainID string) repository.ServiceDomain {
	t.Helper()
	item, err := store.GetServiceDomain(context.Background(), appID, envID, domainID)
	if err != nil {
		t.Fatal(err)
	}
	return item
}

// The core §19 guarantee: one malformed domain does not block the fleet.
// The bad domain is created last, so it is unambiguously the most
// recently defined candidate -- the culprit-selection heuristic.
func TestReconcileQuarantinesOneDomainAndPublishesTheRest(t *testing.T) {
	r, store, _ := newQuarantineTestReconciler(t, "bad.invalid.test")
	appID, envID := seedFleet(t, store)
	goodID := seedRoutableDomain(t, store, appID, envID, "good.example.test")
	badID := seedRoutableDomain(t, store, appID, envID, "bad.invalid.test")

	result, err := r.Reconcile(context.Background())
	if err != nil {
		t.Fatalf("Reconcile returned an error; the good domain should still have published: %v", err)
	}
	if result.Routes != 1 {
		t.Fatalf("routes = %d, want 1 (only the surviving good domain)", result.Routes)
	}

	good := domainByID(t, store, appID, envID, goodID)
	if good.PublishState != models.PublishStatePublished {
		t.Fatalf("good domain publish_state = %q, want published", good.PublishState)
	}
	bad := domainByID(t, store, appID, envID, badID)
	if bad.PublishState != models.PublishStateInvalid {
		t.Fatalf("bad domain publish_state = %q, want invalid", bad.PublishState)
	}
	if !strings.Contains(bad.PublishError, "bad.invalid.test") {
		t.Fatalf("publish_error missing the validator output: %q", bad.PublishError)
	}
}

// §19.3 presumes the most recently changed candidate guilty. "Changed" has
// to mean the domain's own definition and not the row's updated_at, because
// this package writes updated_at itself: publishing stamps one identical
// timestamp across the whole fleet. Read from there, the comparison
// collapses after a single successful pass into "whichever domain sorts
// first by name" -- so here the innocent domain is deliberately the one
// that sorts first.
func TestWorstOffenderIgnoresThePublishBookkeepingStamp(t *testing.T) {
	r, store, rejectGate := newQuarantineTestReconciler(t, "zzz.example.test")
	appID, envID := seedFleet(t, store)
	// Seeded first so it is never the most recently defined. It exists only
	// to be deleted before the second pass: that changes the render, and
	// without a change the hash skip would return early and never reach the
	// validator again.
	spacerID := seedRoutableDomain(t, store, appID, envID, "aab.example.test")
	innocentID := seedRoutableDomain(t, store, appID, envID, "aaa.example.test")
	culpritID := seedRoutableDomain(t, store, appID, envID, "zzz.example.test")

	// Pass one accepts everything, and publishing flattens updated_at across
	// all three rows -- the write that used to destroy the heuristic.
	if err := os.Remove(rejectGate); err != nil {
		t.Fatal(err)
	}
	if _, err := r.Reconcile(context.Background()); err != nil {
		t.Fatal(err)
	}

	if err := store.DeleteServiceDomain(context.Background(), appID, envID, spacerID); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(rejectGate, nil, 0o600); err != nil {
		t.Fatal(err)
	}

	result, err := r.Reconcile(context.Background())
	if err != nil {
		t.Fatalf("quarantining the culprit should have let the rest publish: %v", err)
	}
	if result.Routes != 1 {
		t.Fatalf("routes = %d, want 1: only the culprit should have been excluded", result.Routes)
	}
	if got := domainByID(t, store, appID, envID, culpritID); got.PublishState != models.PublishStateInvalid {
		t.Fatalf("culprit publish_state = %q, want invalid: its definition changed last", got.PublishState)
	}
	if got := domainByID(t, store, appID, envID, innocentID); got.PublishState != models.PublishStatePublished {
		t.Fatalf("innocent publish_state = %q, want published: it only sorts first by name", got.PublishState)
	}
}

// Editing an invalid domain is how it re-enters the fleet: the repository
// resets publish_state to unpublished on any domain_name update
// (internal/repository/domains_v2.go), which is what makes it a candidate
// again on the next Reconcile.
func TestEditingAnInvalidDomainReadmitsItToTheFleet(t *testing.T) {
	r, store, _ := newQuarantineTestReconciler(t, "bad.invalid.test")
	appID, envID := seedFleet(t, store)
	goodID := seedRoutableDomain(t, store, appID, envID, "good.example.test")
	badID := seedRoutableDomain(t, store, appID, envID, "bad.invalid.test")

	if _, err := r.Reconcile(context.Background()); err != nil {
		t.Fatal(err)
	}
	if domainByID(t, store, appID, envID, badID).PublishState != models.PublishStateInvalid {
		t.Fatal("setup: domain was not quarantined")
	}

	fixed := domainByID(t, store, appID, envID, badID)
	if _, err := store.UpdateServiceDomain(context.Background(), appID, envID, badID, "fixed.example.test", fixed.ServiceID); err != nil {
		t.Fatal(err)
	}
	if got := domainByID(t, store, appID, envID, badID); got.PublishState != models.PublishStateUnpublished {
		t.Fatalf("publish_state after edit = %q, want unpublished immediately (before any reconcile)", got.PublishState)
	}

	result, err := r.Reconcile(context.Background())
	if err != nil {
		t.Fatalf("the corrected domain should reconcile cleanly now: %v", err)
	}
	if result.Routes != 2 {
		t.Fatalf("routes = %d, want 2: the corrected domain should be back in the fleet", result.Routes)
	}
	if got := domainByID(t, store, appID, envID, badID); got.PublishState != models.PublishStatePublished {
		t.Fatalf("corrected domain publish_state = %q, want published", got.PublishState)
	}
	if got := domainByID(t, store, appID, envID, goodID); got.PublishState != models.PublishStatePublished {
		t.Fatalf("the unrelated good domain should have stayed published throughout: %q", got.PublishState)
	}
}

// The quarantine loop must terminate rather than walking the whole fleet
// one at a time when several domains fail together for an unrelated
// reason -- everything remaining goes back to unpublished instead.
func TestReconcileQuarantineCapTerminates(t *testing.T) {
	names := make([]string, 0, maxQuarantinesPerPass+2)
	for i := 0; i < maxQuarantinesPerPass+2; i++ {
		names = append(names, "bad-"+string(rune('a'+i))+".invalid.test")
	}
	r, store, _ := newQuarantineTestReconciler(t, names...)
	appID, envID := seedFleet(t, store)
	ids := make([]string, 0, len(names))
	for _, name := range names {
		ids = append(ids, seedRoutableDomain(t, store, appID, envID, name))
	}

	result, err := r.Reconcile(context.Background())
	if err == nil {
		t.Fatal("expected Reconcile to give up and return an error")
	}
	if result.Routes != 0 {
		t.Fatalf("routes = %d after giving up, want 0", result.Routes)
	}

	invalidCount, unpublishedCount := 0, 0
	for _, id := range ids {
		switch domainByID(t, store, appID, envID, id).PublishState {
		case models.PublishStateInvalid:
			invalidCount++
		case models.PublishStateUnpublished:
			unpublishedCount++
		}
	}
	if invalidCount != maxQuarantinesPerPass {
		t.Fatalf("quarantined = %d, want exactly the cap (%d)", invalidCount, maxQuarantinesPerPass)
	}
	if unpublishedCount != len(names)-maxQuarantinesPerPass {
		t.Fatalf("unpublished = %d, want %d (everyone past the cap)", unpublishedCount, len(names)-maxQuarantinesPerPass)
	}
}

// A render that fails with nothing left in it cannot be any domain's
// fault, so the pass must retract the quarantines it just made rather than
// leaving healthy domains stuck at invalid -- which only an edit to each
// domain row would clear -- because Caddy itself was the broken part.
func TestReconcileReleasesQuarantinesWhenTheEmptyFleetStillFails(t *testing.T) {
	// A stub that rejects every config, broken root Caddyfile or broken
	// caddy binary -- not a bad domain. The domain-matching stub cannot
	// express this: it passes an empty render by construction.
	r, store, _ := newTestReconciler(t, 1)
	appID, envID := seedFleet(t, store)
	firstID := seedRoutableDomain(t, store, appID, envID, "a.example.test")
	secondID := seedRoutableDomain(t, store, appID, envID, "b.example.test")

	if _, err := r.Reconcile(context.Background()); err == nil {
		t.Fatal("expected Reconcile to report the failure")
	}

	for _, id := range []string{firstID, secondID} {
		got := domainByID(t, store, appID, envID, id)
		if got.PublishState != models.PublishStateUnpublished {
			t.Fatalf("publish_state = %q, want unpublished: an empty render that still fails exonerates every domain", got.PublishState)
		}
		if got.PublishError != "" {
			t.Fatalf("publish_error = %q, want empty: the quarantine was retracted", got.PublishError)
		}
	}
}

// Add-time validation itself (caddy.ValidateSiteBlock, called from the
// domain-create/update handlers) is tested directly in
// internal/caddy/runtime_test.go -- no need to duplicate it here.
