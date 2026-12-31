package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/furious-fury/HostForge/internal/appfiles"
	"github.com/furious-fury/HostForge/internal/bootstrap"

	"github.com/furious-fury/HostForge/internal/config"
	"github.com/furious-fury/HostForge/internal/crypto/envcrypt"
	"github.com/furious-fury/HostForge/internal/database"
	"github.com/furious-fury/HostForge/internal/docker"
	githubapp "github.com/furious-fury/HostForge/internal/github/app"
	"github.com/furious-fury/HostForge/internal/hostmetrics"
	"github.com/furious-fury/HostForge/internal/logging"
	logsapi "github.com/furious-fury/HostForge/internal/logs"
	"github.com/furious-fury/HostForge/internal/models"
	"github.com/furious-fury/HostForge/internal/notify"
	"github.com/furious-fury/HostForge/internal/obs"
	reconcilecaddy "github.com/furious-fury/HostForge/internal/reconcile/caddy"
	"github.com/furious-fury/HostForge/internal/redact"
	"github.com/furious-fury/HostForge/internal/repository"
	"github.com/furious-fury/HostForge/internal/reqctx"
	"github.com/furious-fury/HostForge/internal/services"
	"github.com/furious-fury/HostForge/internal/updates"
	"github.com/furious-fury/HostForge/internal/version"
	"github.com/furious-fury/HostForge/internal/workers"
	"github.com/moby/moby/client"
)

// serverStartedAt is used for uptime in /api/settings.
var serverStartedAt = time.Now().UTC()

func main() {
	if len(os.Args) > 1 && os.Args[1] == appfiles.Command {
		os.Exit(appfiles.Main(os.Args[2:]))
	}
	if len(os.Args) > 1 && os.Args[1] == "login" {
		os.Exit(runLogin(os.Args[2:], os.Stdout, os.Stderr))
	}
	log := logging.New()
	code := runServer(log, os.Args[1:])
	os.Exit(code)
}

func runServer(log *slog.Logger, args []string) int {
	defaultListen := strings.TrimSpace(os.Getenv(config.ListenEnv))
	if defaultListen == "" {
		defaultListen = ":8080"
	}
	defaultWebhookPath := strings.TrimSpace(os.Getenv(config.WebhookBasePathEnv))
	if defaultWebhookPath == "" {
		defaultWebhookPath = "/hooks/github"
	}
	defaultWebhookBodyLimit := cfgIntDefault(config.WebhookMaxBodyBytesEnv, 1_048_576)
	defaultWebhookAsync := cfgBoolDefault(config.WebhookAsyncEnv, false)

	fs := flagSet("server")
	dataDir := fs.String("data-dir", "", "data directory (overrides "+config.DataDirEnv+")")
	listen := fs.String("listen", defaultListen, "listen address (overrides "+config.ListenEnv+")")
	webhookPath := fs.String("webhook-path", defaultWebhookPath, "github webhook route path (overrides "+config.WebhookBasePathEnv+")")
	webhookMaxBodyBytes := fs.Int("webhook-max-body-bytes", defaultWebhookBodyLimit, "max webhook payload body in bytes (overrides "+config.WebhookMaxBodyBytesEnv+")")
	webhookAsync := fs.Bool("webhook-async", defaultWebhookAsync, "accept and process webhooks asynchronously (overrides "+config.WebhookAsyncEnv+")")
	showVersion := fs.Bool("version", false, "print the version and exit")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if *showVersion {
		fmt.Printf("%s commit=%s build_time=%s\n", version.Display(), firstNonEmpty(version.Commit, "unknown"), firstNonEmpty(version.BuildTime, "unknown"))
		return 0
	}

	cfg, err := config.Load(*dataDir)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: config: %v\n", err)
		return 1
	}
	cfg.ListenAddr = strings.TrimSpace(*listen)
	if err := (bootstrap.Config{Enabled: cfg.BootstrapEnabled, PublicIP: cfg.BootstrapPublicIP, HTTPSPort: cfg.BootstrapHTTPSPort, ExpiresAt: cfg.BootstrapExpiresAt}).Validate(); err != nil {
		fmt.Fprintf(os.Stderr, "error: bootstrap config: %v\n", err)
		return 2
	}
	if cfg.BootstrapEnabled {
		host, _, splitErr := net.SplitHostPort(cfg.ListenAddr)
		if splitErr != nil || !(host == "127.0.0.1" || host == "::1" || strings.EqualFold(host, "localhost")) {
			fmt.Fprintln(os.Stderr, "error: bootstrap mode requires HOSTFORGE_LISTEN to be loopback-only")
			return 2
		}
	}
	cfg.WebhookBasePath = normalizeRoutePath(*webhookPath)
	cfg.WebhookMaxBodyBytes = *webhookMaxBodyBytes
	cfg.WebhookAsync = *webhookAsync
	if cfg.ListenAddr == "" {
		fmt.Fprintln(os.Stderr, "error: listen address must not be empty")
		return 2
	}
	if strings.TrimSpace(cfg.APIToken) == "" {
		fmt.Fprintf(os.Stderr, "error: %s must be set\n", config.APITokenEnv)
		return 2
	}
	if strings.TrimSpace(cfg.SessionSecret) == "" {
		fmt.Fprintf(os.Stderr, "error: %s must be set\n", config.SessionSecretEnv)
		return 2
	}
	if len(strings.TrimSpace(cfg.SessionSecret)) < 16 {
		fmt.Fprintf(os.Stderr, "error: %s must be at least 16 characters\n", config.SessionSecretEnv)
		return 2
	}
	if strings.TrimSpace(cfg.SessionCookieName) == "" {
		fmt.Fprintln(os.Stderr, "error: session cookie name must not be empty")
		return 2
	}
	if cfg.SessionTTLMinutes <= 0 {
		fmt.Fprintln(os.Stderr, "error: session ttl minutes must be > 0")
		return 2
	}
	if strings.TrimSpace(cfg.WebhookSecret) == "" {
		fmt.Fprintf(os.Stderr, "error: %s must be set\n", config.WebhookSecretEnv)
		return 2
	}
	if strings.TrimSpace(os.Getenv(config.EnvEncryptionKeyEnv)) == "" {
		fmt.Fprintf(os.Stderr, "error: %s is required\n", config.EnvEncryptionKeyEnv)
		return 2
	}
	if cfg.WebhookRateLimitPerMinute <= 0 {
		fmt.Fprintln(os.Stderr, "error: webhook rate limit per minute must be > 0")
		return 2
	}
	if cfg.LoginRateLimitPerMinute <= 0 {
		fmt.Fprintln(os.Stderr, "error: login rate limit per minute must be > 0")
		return 2
	}
	if cfg.ShutdownTimeoutSeconds <= 0 {
		fmt.Fprintln(os.Stderr, "error: shutdown timeout seconds must be > 0")
		return 2
	}
	if cfg.WebhookMaxBodyBytes <= 0 {
		fmt.Fprintln(os.Stderr, "error: webhook max body bytes must be > 0")
		return 2
	}
	if err := services.ValidateRuntimeConfig(cfg); err != nil {
		fmt.Fprintf(os.Stderr, "error: runtime config: %v\n", err)
		return 2
	}

	for _, d := range []string{cfg.DataDir, cfg.WorktreesDir(), cfg.BuildsDir(), cfg.LogsDir()} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			fmt.Fprintf(os.Stderr, "error: mkdir %s: %v\n", d, err)
			return 1
		}
	}

	ctx := context.Background()
	if err := services.ValidateRailpackReadiness(ctx, cfg); err != nil {
		fmt.Fprintf(os.Stderr, "error: railpack readiness: %v\n", err)
		return 2
	}
	db, err := database.OpenSQLite(ctx, cfg.DBPath())
	if err != nil {
		if errors.Is(err, database.ErrSchemaNewerThanBinary) {
			fmt.Fprintf(os.Stderr, "error: %v\n", err)
		} else {
			fmt.Fprintf(os.Stderr, "error: sqlite: %v\n", err)
		}
		return 1
	}
	defer db.Close()

	// One Docker client is shared by every deploy, provisioning, and metrics path
	// instead of each constructing and closing its own (ADR-0002 §8.2). Deferred
	// after db.Close() so it closes first on shutdown (defers run LIFO).
	dockerClient, err := docker.NewClient(ctx)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: docker: %v\n", err)
		return 1
	}
	defer dockerClient.Close()

	store := repository.New(db)
	// Constructed before shutdownCtx exists, because the backfill below needs
	// a synchronous reconcile. Its periodic loop starts later, alongside the
	// rest of the background loops, once shutdownCtx is available.
	caddyReconciler := reconcilecaddy.New(log, cfg, store)
	if moved, err := store.MoveSslipServiceDomains(ctx, cfg.FreeDomain()); err != nil {
		log.Warn("move sslip.io domains to the current address failed", "error", err)
	} else if moved > 0 {
		log.Info("moved sslip.io domains to the current address", "moved", moved)
	}
	if err := restoreFreeAddress(ctx, cfg, store); err != nil {
		log.Warn("serve the dashboard on its free address failed", "error", err)
	}
	if created, err := store.EnsureActivePlatformServiceDomains(ctx, cfg.FreeDomain()); err != nil {
		log.Warn("backfill platform share domains failed", "error", err)
	} else if created > 0 {
		if _, err := caddyReconciler.Reconcile(ctx); err != nil {
			log.Warn("sync backfilled platform share domains failed", "created", created, "error", err)
		} else {
			log.Info("backfilled platform share domains", "created", created)
		}
	}
	// shutdownCtx is cancelled on SIGINT/SIGTERM. Every background loop below
	// takes it directly and stops on its own the moment it's cancelled — the
	// same context that tells us a signal arrived is what tells the loops to
	// stop, so there is no separate "now cancel the loops" step later. The
	// HTTP listener does not use this ctx directly (http.Server has no such
	// parameter); it's drained explicitly via Shutdown() below instead.
	shutdownCtx, stopSignalNotify := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stopSignalNotify()

	services.StartCaddyCertPollLoop(shutdownCtx, log, cfg, store, obs.WithStore(context.Background(), store))
	startServiceMetricSampler(shutdownCtx, log, store, dockerClient)
	webhookLimiter := newFixedWindowLimiter(cfg.WebhookRateLimitPerMinute, time.Minute)
	loginLimiter := newFixedWindowLimiter(cfg.LoginRateLimitPerMinute, time.Minute)

	hostReader := hostmetrics.DefaultReader(hostmetrics.ParseReaderOptionsFromEnv())
	hostSampler := hostmetrics.NewSampler(hostmetrics.IntervalFromEnv(5000), hostmetrics.CapacityFromEnv(360), hostReader)
	hostSampler.Start(shutdownCtx)
	startMinuteHistory(shutdownCtx, log, store, hostSampler)
	updateChecker := updates.New(log, version.String())
	updateChecker.Start(shutdownCtx)

	// HOSTFORGE_ENV_ENCRYPTION_KEY presence was already checked above; construct
	// the sealer and confirm it's the same key that sealed this database's
	// existing secrets before anything else runs (ADR-0002 §20.4). A mismatched
	// key is not recoverable — every secret it sealed is permanently unreadable
	// with any other key — so this must be a startup failure, not a degraded
	// feature.
	envSealer, err := envcrypt.NewFromBase64Key(strings.TrimSpace(os.Getenv(config.EnvEncryptionKeyEnv)))
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %s: %v\n", config.EnvEncryptionKeyEnv, err)
		return 1
	}
	if err := envcrypt.VerifyOrInitCanary(envSealer,
		func() ([]byte, bool, error) { return store.GetEncryptionCanary(ctx) },
		func(sealed []byte) error { return store.SetEncryptionCanary(ctx, sealed) },
	); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	services.StartDatabaseInstanceReconciliationLoop(shutdownCtx, log, store, envSealer, dockerClient)

	// Built here, ahead of its usual place below the operations runtimes,
	// because the deploy runtime's handler needs handler.newGitAuthResolver.
	handler := &server{
		log:             log,
		cfg:             cfg,
		store:           store,
		webhookLimiter:  webhookLimiter,
		loginLimiter:    loginLimiter,
		hostSampler:     hostSampler,
		envSealer:       envSealer,
		dockerClient:    dockerClient,
		routeNotifier:   caddyReconciler,
		caddyReconciler: caddyReconciler,
		updates:         updateChecker,
	}

	// Database operations run on the generic operations queue. The runtime
	// recovers abandoned work as part of Start, before any worker begins, so
	// the ordering between recovery and the workers cannot be got wrong.
	// It owns that recovery for the process (deployRuntime below skips it),
	// so it must start first.
	operationsRuntime, err := workers.New(workers.Config{
		Log:         log,
		Store:       store,
		Concurrency: cfg.DatabaseOperationConcurrency,
	})
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: operations runtime: %v\n", err)
		return 1
	}
	if err := operationsRuntime.Register(services.NewDatabaseOperationHandlers(
		log, store, envSealer, dockerClient, cfg.DataDir, cfg.DatabaseMinFreeDiskBytes, cfg, caddyReconciler,
	)...); err != nil {
		fmt.Fprintf(os.Stderr, "error: register database operation handlers: %v\n", err)
		return 1
	}
	fileBackups, err := services.NewFileBackups(log, cfg, store, envSealer, dockerClient)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: file backups: %v\n", err)
		return 1
	}
	handler.fileBackups = fileBackups
	if err := operationsRuntime.Register(fileBackups.BackupHandler()); err != nil {
		fmt.Fprintf(os.Stderr, "error: register file backup handler: %v\n", err)
		return 1
	}
	if err := operationsRuntime.Start(shutdownCtx); err != nil {
		fmt.Fprintf(os.Stderr, "error: start operations runtime: %v\n", err)
		return 1
	}

	// Sweep containers a killed deploy left running. This must sit here, in
	// the one slot between the two Starts: operation recovery (run inside the
	// Start above) has settled every deployment's status and each binding's
	// active_deployment_id, so an orphan is now identifiable -- but the deploy
	// runtime below is not claiming yet, so a new deploy's candidate container,
	// legitimately not the active one during its own build, cannot be mistaken
	// for an orphan and reaped mid-build. Best-effort: a sweep failure is
	// logged, never fatal to startup.
	// A command of a deploy that ended in the middle must not go on, while the
	// old version starts again on the same files. No deploy runs yet, so every
	// command is a left one.
	if err := docker.RemoveDeployCommands(shutdownCtx, dockerClient); err != nil {
		log.Warn("could not remove the command of a broken deploy", "error", err)
	}
	if removed, err := services.SweepOrphanedDeployContainers(shutdownCtx, log, store, dockerClient); err != nil {
		log.Warn("orphan container sweep failed", "error", err)
	} else if removed > 0 {
		log.Info("swept orphaned deploy containers at startup", "removed", removed)
	}

	if err := docker.RemoveBuildPlans(shutdownCtx, dockerClient); err != nil {
		log.Warn("remove left build plans failed", "error", err)
	}

	if err := services.StartAppsAfterBrokenDeploy(shutdownCtx, log, store, dockerClient); err != nil {
		log.Warn("start apps after a broken deploy failed", "error", err)
	}

	// Deploys get their own runtime and concurrency knob, separate from
	// database operations (ADR-0002 phase 2): a stuck build must not starve
	// database provisioning, and vice versa. SkipRecovery is set because
	// recovery is process-wide and operationsRuntime, started above, already
	// owns it.
	settings, err := services.ServerSettings(ctx, store, cfg)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		return 1
	}
	deployRuntime, err := workers.New(workers.Config{
		Log:            log,
		Store:          store,
		Concurrency:    settings.DeployConcurrency,
		MaxConcurrency: config.MaxDeployConcurrency,
		SkipRecovery:   true,
	})
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: deploy runtime: %v\n", err)
		return 1
	}
	if err := deployRuntime.Register(services.NewDeployOperationHandler(
		log, cfg, store, envSealer, dockerClient,
		func(ctx context.Context) services.GitAuthResolver { return handler.newGitAuthResolver(ctx) },
		caddyReconciler,
	), fileBackups.RestoreHandler()); err != nil {
		fmt.Fprintf(os.Stderr, "error: register deploy operation handler: %v\n", err)
		return 1
	}
	if err := deployRuntime.Start(shutdownCtx); err != nil {
		fmt.Fprintf(os.Stderr, "error: start deploy runtime: %v\n", err)
		return 1
	}

	handler.deployRuntime = deployRuntime

	// A job can take hours, so jobs must not keep deploys or database work
	// waiting.
	scheduledJobs := services.NewScheduledJobs(log, cfg, store, envSealer, dockerClient)
	handler.scheduledJobs = scheduledJobs
	if err := scheduledJobs.RemoveLeftovers(shutdownCtx); err != nil {
		log.Warn("remove leftover scheduled jobs failed", "error", err)
	}
	jobRuntime, err := workers.New(workers.Config{Log: log, Store: store, Concurrency: services.ScheduledJobConcurrency, SkipRecovery: true})
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: scheduled job runtime: %v\n", err)
		return 1
	}
	if err := jobRuntime.Register(scheduledJobs); err != nil {
		fmt.Fprintf(os.Stderr, "error: register scheduled job handler: %v\n", err)
		return 1
	}
	if err := jobRuntime.Start(shutdownCtx); err != nil {
		fmt.Fprintf(os.Stderr, "error: start scheduled job runtime: %v\n", err)
		return 1
	}

	caddyReconciler.Start(shutdownCtx)
	services.StartSupersededContainerLoop(shutdownCtx, log, store, dockerClient, caddyReconciler)
	services.StartSharedNetworkLoop(shutdownCtx, log, dockerClient)
	services.StartDatabasePurgeLoop(shutdownCtx, log, store, dockerClient)
	services.StartDatabaseBackupScheduleLoop(shutdownCtx, log, store, cfg.DatabaseTransferMaxPerHour)
	services.StartDatabaseBackupRetentionLoop(shutdownCtx, log, store, envSealer)
	fileBackups.Start(shutdownCtx)
	scheduledJobs.Start(shutdownCtx)
	gatewayWG := services.StartDatabaseGatewayOperationLoop(shutdownCtx, log, cfg, store, envSealer, dockerClient, caddyReconciler)
	services.StartProblemWatch(shutdownCtx, log, cfg, store, dockerClient)
	handler.notifier = notify.New(log, store, envSealer, notify.NewSender(nil), handler.dashboardURL)
	handler.notifier.Start(shutdownCtx)
	services.StartControlPlaneSnapshotLoop(shutdownCtx, log, cfg, store, envSealer)
	handler.cleaner = services.NewCleaner(log, cfg, store, dockerClient)
	handler.cleaner.Start(shutdownCtx)

	mux := http.NewServeMux()
	mux.HandleFunc(cfg.WebhookBasePath, handler.withRequestContext(handler.handleGitHubWebhook))
	mux.HandleFunc("/auth/session", handler.withRequestContext(handler.handleSessionRoutes))
	mux.HandleFunc("/auth/methods", handler.withRequestContext(handler.handleSignInMethods))
	mux.HandleFunc("/auth/github", handler.withRequestContext(handler.handleGitHubSignInStart))
	mux.HandleFunc("/auth/github/callback", handler.withRequestContext(handler.handleGitHubSignInCallback))
	mux.HandleFunc("/api/access", handler.withRequestContext(handler.requireManagementAuth(handler.handleAccess)))
	mux.HandleFunc("/api/access/", handler.withRequestContext(handler.requireManagementAuth(handler.handleAccess)))
	mux.HandleFunc("/api/version", handler.withRequestContext(handler.handleVersionGet))
	mux.HandleFunc("/api/system/status", handler.withRequestContext(handler.requireManagementAuth(handler.handleSystemStatus)))
	mux.HandleFunc("/api/onboarding", handler.withRequestContext(handler.requireManagementAuth(handler.handleOnboardingRoutes)))
	mux.HandleFunc("/api/system/host/snapshot", handler.withRequestContext(handler.requireManagementAuth(handler.handleHostSnapshot)))
	mux.HandleFunc("/api/system/host/history", handler.withRequestContext(handler.requireManagementAuth(handler.handleHostHistory)))
	mux.HandleFunc("/api/settings", handler.withRequestContext(handler.requireManagementAuth(handler.handleSettingsRoutes)))
	mux.HandleFunc("/api/settings/", handler.withRequestContext(handler.requireManagementAuth(handler.handleSettingsRoutes)))
	mux.HandleFunc("/api/repositories/compose", handler.withRequestContext(handler.requireManagementAuth(handler.handleRepositoryCompose)))
	mux.HandleFunc("/api/repositories/branches", handler.withRequestContext(handler.requireManagementAuth(handler.handleRepositoryBranches)))
	mux.HandleFunc("/api/github/", handler.withRequestContext(handler.requireManagementAuth(handler.handleGitHubAppRoutes)))
	mux.HandleFunc("/api/applications", handler.withRequestContext(handler.requireManagementAuth(handler.handleApplications)))
	mux.HandleFunc("/api/applications/", handler.withRequestContext(handler.requireManagementAuth(handler.handleApplications)))
	mux.HandleFunc("/api/domains", handler.withRequestContext(handler.requireManagementAuth(handler.handleDomains)))
	mux.HandleFunc("/api/databases", handler.withRequestContext(handler.requireManagementAuth(handler.handleDatabases)))
	mux.HandleFunc("/api/storage", handler.withRequestContext(handler.requireManagementAuth(handler.handleStorage)))
	mux.HandleFunc("/api/database-engines", handler.withRequestContext(handler.requireManagementAuth(handler.handleDatabaseEngines)))
	mux.HandleFunc("/api/database-gateways/", handler.withRequestContext(handler.requireManagementAuth(handler.handleDatabaseGateways)))
	mux.HandleFunc("/api/database-gateway-operations/", handler.withRequestContext(handler.requireManagementAuth(handler.handleDatabaseGatewayOperations)))
	mux.HandleFunc("/api/database-external-connections/", handler.withRequestContext(handler.requireManagementAuth(handler.handleDatabaseExternalConnections)))
	mux.HandleFunc("/api/backup-destinations", handler.withRequestContext(handler.requireManagementAuth(handler.handleBackupDestinations)))
	mux.HandleFunc("/api/backup-destinations/", handler.withRequestContext(handler.requireManagementAuth(handler.handleBackupDestinations)))
	mux.HandleFunc("/api/database-instances/", handler.withRequestContext(handler.requireManagementAuth(handler.handleDatabaseInstances)))
	mux.HandleFunc("/api/database-backups/", handler.withRequestContext(handler.requireManagementAuth(handler.handleDatabaseBackups)))
	mux.HandleFunc("/api/scheduled-jobs", handler.withRequestContext(handler.requireManagementAuth(handler.handleScheduledJobs)))
	mux.HandleFunc("/api/scheduled-jobs/", handler.withRequestContext(handler.requireManagementAuth(handler.handleScheduledJobs)))
	mux.HandleFunc("/api/scheduled-job-runs/", handler.withRequestContext(handler.requireManagementAuth(handler.handleScheduledJobRuns)))
	mux.HandleFunc("/api/file-backups", handler.withRequestContext(handler.requireManagementAuth(handler.handleFileBackups)))
	mux.HandleFunc("/api/file-backups/", handler.withRequestContext(handler.requireManagementAuth(handler.handleFileBackups)))
	mux.HandleFunc("/api/database-bindings/", handler.withRequestContext(handler.requireManagementAuth(handler.handleDatabaseBindings)))
	mux.HandleFunc("/api/database-operations/", handler.withRequestContext(handler.requireManagementAuth(handler.handleDatabaseOperations)))
	mux.HandleFunc("/api/database-services/", handler.withRequestContext(handler.requireManagementAuth(handler.handleDatabaseServices)))
	mux.HandleFunc("/api/services/", handler.withRequestContext(handler.requireManagementAuth(handler.handleServices)))
	mux.HandleFunc("/api/events", handler.withRequestContext(handler.requireManagementAuth(handler.handlePlatformEvents)))
	mux.HandleFunc("/api/deployments", handler.withRequestContext(handler.requireManagementAuth(handler.handleDeploymentsV2Collection)))
	mux.HandleFunc("/api/deployments/", handler.withRequestContext(handler.requireManagementAuth(handler.handleDeploymentRoutes)))
	mux.HandleFunc("/api/observability/", handler.withRequestContext(handler.requireManagementAuth(handler.handleObservabilityRoutes)))
	registerStaticUIRoutes(mux, log)

	httpServer := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           handler.protectBrowser(mux),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       0,
		WriteTimeout:      0,
		IdleTimeout:       60 * time.Second,
	}
	serveErr := make(chan error, 1)
	go func() {
		log.Info("hostforge server listening", "listen", cfg.ListenAddr, "webhook_path", cfg.WebhookBasePath, "webhook_async", cfg.WebhookAsync)
		serveErr <- httpServer.ListenAndServe()
	}()

	select {
	case err := <-serveErr:
		if err != nil && err != http.ErrServerClosed {
			fmt.Fprintf(os.Stderr, "error: server: %v\n", err)
			return 1
		}
		return 0
	case <-shutdownCtx.Done():
		log.Info("shutdown: signal received")
	}

	// Bounds both drains below. Background loops above already stopped (or are
	// stopping) on their own, since they share shutdownCtx directly.
	drainCtx, cancelDrain := context.WithTimeout(context.Background(), time.Duration(cfg.ShutdownTimeoutSeconds)*time.Second)
	defer cancelDrain()

	log.Info("shutdown: stopping http listener")
	if err := httpServer.Shutdown(drainCtx); err != nil {
		log.Warn("shutdown: http listener did not drain cleanly", "error", err)
	}
	// Deploys are drained first: they are the long pole on the shared
	// shutdown budget (a build can run minutes; a database operation rarely
	// does), so giving them the deadline first leaves the least-loaded queue
	// to absorb whatever time that costs the others. A claimed deploy runs
	// on a context detached from shutdownCtx, same as a database operation,
	// so it is drained rather than cancelled.
	//
	// That detachment is necessary but not sufficient: the process tree has
	// to survive the signal too. This depends on the systemd unit setting
	// KillMode=mixed (scripts/install.sh). Under systemd's default,
	// control-group, the SIGTERM that begins this shutdown also reaches the
	// railpack and buildctl children the deploy spawned, so the deploy this
	// drain exists to protect is already dead when the drain starts -- and
	// it reports its child's "signal: terminated" as a build failure.
	log.Info("shutdown: draining in-flight deploys")
	if err := deployRuntime.Wait(drainCtx); err != nil {
		log.Warn("shutdown: deploy drain timed out; leases released for recovery", "error", err)
	} else {
		log.Info("shutdown: deploys drained")
	}

	// Database and gateway operations are the same shape as deploys: a claimed
	// operation owns a container, a volume, or an in-progress restore, and runs
	// on a context detached from shutdownCtx so it is drained rather than
	// cancelled. Past the deadline the process exits with the lease still held
	// and the next boot recovers it once the lease expires.
	log.Info("shutdown: draining in-flight database operations")
	if err := operationsRuntime.Wait(drainCtx); err != nil {
		// Past the deadline the runtime releases the leases it could not
		// drain, so the next start recovers that work immediately.
		log.Warn("shutdown: operation drain timed out; leases released for recovery", "error", err)
	} else {
		log.Info("shutdown: database operations drained")
	}
	// A job that takes longer counts as interrupted, and does not run again.
	if err := jobRuntime.Wait(drainCtx); err != nil {
		log.Warn("shutdown: scheduled jobs were still running", "error", err)
	}
	gatewayDone := make(chan struct{})
	go func() {
		gatewayWG.Wait()
		close(gatewayDone)
	}()
	select {
	case <-gatewayDone:
		log.Info("shutdown: gateway operations drained")
	case <-drainCtx.Done():
		log.Warn("shutdown: gateway operation drain timed out; exiting with operations still in flight")
	}

	// dockerClient and db close via their defers above, in that order.
	log.Info("shutdown: complete")
	return 0
}

type server struct {
	log                     *slog.Logger
	cfg                     *config.Config
	store                   *repository.Store
	webhookLimiter          *fixedWindowLimiter
	loginLimiter            *fixedWindowLimiter
	passwordChecks          passwordChecker
	hostSampler             *hostmetrics.Sampler
	hostSnapCache           hostSnapshotCache
	envSealer               *envcrypt.Sealer
	appCache                *appClientHolder
	githubRepoLister        githubRepositoryLister
	databaseGatewayDomainMu sync.RWMutex
	dockerClient            *client.Client
	routeNotifier           services.RouteNotifier
	// caddyReconciler is the concrete reconciler, held separately from
	// routeNotifier for the few callers that need a synchronous result --
	// an operator-triggered settings sync, and the platform-domain-change
	// rollback path. Both fields point at the same instance.
	caddyReconciler *reconcilecaddy.Reconciler
	// deployRuntime takes a new number of simultaneous deploys from Settings.
	deployRuntime *workers.Runtime
	// githubSignIn holds other addresses for GitHub in tests. Empty means GitHub.
	githubSignIn githubapp.SignIn
	// updates knows if a newer release exists. A nil one knows of none.
	updates *updates.Checker
	// notifier sends messages, such as to Slack or by email.
	notifier      *notify.Notifier
	cleaner       *services.Cleaner
	fileBackups   *services.FileBackups
	scheduledJobs *services.ScheduledJobs
}

type githubPushPayload struct {
	Ref        string `json:"ref"`
	After      string `json:"after"`
	Repository struct {
		CloneURL string `json:"clone_url"`
	} `json:"repository"`
}

func (s *server) handleGitHubWebhook(w http.ResponseWriter, r *http.Request) {
	requestID := strings.TrimSpace(r.Header.Get("X-GitHub-Delivery"))
	if requestID == "" {
		requestID = reqctx.RequestID(r.Context())
	}
	if requestID == "" {
		requestID = newRequestID()
	}
	ctx := reqctx.WithRequestID(r.Context(), requestID)
	r = r.WithContext(ctx)
	log := s.requestLog(r)
	remoteIP := requestIP(r)

	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{
			"status":     "error",
			"request_id": requestID,
			"error":      "method_not_allowed",
		})
		return
	}
	if !strings.Contains(strings.ToLower(strings.TrimSpace(r.Header.Get("Content-Type"))), "application/json") {
		writeJSON(w, http.StatusUnsupportedMediaType, map[string]string{
			"status":     "error",
			"request_id": requestID,
			"error":      "content_type_must_be_application_json",
		})
		return
	}
	if !s.webhookLimiter.Allow(remoteIP, time.Now().UTC()) {
		log.Warn("webhook rejected", "reason", "rate_limited", "remote_ip", remoteIP)
		writeJSON(w, http.StatusTooManyRequests, map[string]string{
			"status":     "error",
			"request_id": requestID,
			"error":      "rate_limited",
		})
		return
	}

	eventType := strings.TrimSpace(r.Header.Get("X-GitHub-Event"))

	r.Body = http.MaxBytesReader(w, r.Body, int64(s.cfg.WebhookMaxBodyBytes))
	defer r.Body.Close()
	body, err := io.ReadAll(r.Body)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"status":     "error",
			"request_id": requestID,
			"error":      "invalid_request_body",
		})
		return
	}
	signature := strings.TrimSpace(r.Header.Get("X-Hub-Signature-256"))
	if signature == "" {
		log.Warn("webhook rejected", "reason", "missing_signature", "remote_ip", remoteIP)
		writeJSON(w, http.StatusUnauthorized, map[string]string{
			"status":     "error",
			"request_id": requestID,
			"error":      "missing_signature",
		})
		return
	}
	if !s.verifyWebhookSignature(r.Context(), signature, body) {
		log.Warn("webhook rejected", "reason", "signature_mismatch", "remote_ip", remoteIP)
		writeJSON(w, http.StatusUnauthorized, map[string]string{
			"status":     "error",
			"request_id": requestID,
			"error":      "invalid_signature",
		})
		return
	}

	if err := s.store.RecordWebhook(r.Context()); err != nil {
		log.Warn("record webhook time failed", "error", err)
	}

	switch eventType {
	case "installation", "installation_repositories":
		s.handleInstallationEvent(r.Context(), log, eventType, body)
		writeJSON(w, http.StatusOK, map[string]string{
			"status":     "ok",
			"request_id": requestID,
			"event":      eventType,
		})
		return
	case "", "push":
		// fall through to push handling below
	default:
		log.Info("ignoring unsupported webhook event", "event", eventType)
		writeJSON(w, http.StatusOK, map[string]string{
			"status":     "ignored",
			"request_id": requestID,
			"reason":     "unsupported_event",
		})
		return
	}

	var payload githubPushPayload
	if err := json.Unmarshal(body, &payload); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"status":     "error",
			"request_id": requestID,
			"error":      "invalid_json_payload",
		})
		return
	}

	repoURL, err := services.CanonicalRepoURL(payload.Repository.CloneURL)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"status":     "error",
			"request_id": requestID,
			"error":      "invalid_repository_clone_url",
		})
		return
	}
	branch, ok := branchFromRef(payload.Ref)
	if !ok {
		log.Info("ignoring non-branch push ref", "ref", payload.Ref)
		writeJSON(w, http.StatusOK, map[string]string{
			"status":     "ignored",
			"request_id": requestID,
			"reason":     "non_branch_ref",
		})
		return
	}
	if isZeroSHA(payload.After) {
		log.Info("ignoring push payload with zero commit sha", "ref", payload.Ref)
		writeJSON(w, http.StatusOK, map[string]string{
			"status":     "ignored",
			"request_id": requestID,
			"reason":     "deleted_ref",
		})
		return
	}

	targets, err := s.store.ListAutoDeployTargets(r.Context())
	if err != nil {
		log.Error("service environment lookup failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{
			"status": "error", "request_id": requestID, "error": "service_environment_lookup_failed",
		})
		return
	}
	matches := make([]repository.AutoDeployTarget, 0)
	for _, candidate := range targets {
		canonical, canonicalErr := services.CanonicalRepoURL(candidate.RepoURL)
		if canonicalErr == nil && canonical == repoURL && candidate.Branch == branch {
			matches = append(matches, candidate)
		}
	}
	if len(matches) == 0 {
		log.Info("ignoring push without matching auto-deploy binding", "repo_url", redact.RepoURLForLog(repoURL), "branch", branch)
		writeJSON(w, http.StatusOK, map[string]string{
			"status": "ignored", "request_id": requestID, "reason": "no_matching_service_environment",
		})
		return
	}

	deploymentIDs := make([]string, 0, len(matches))
	for _, match := range matches {
		target, resolveErr := services.ResolveDeployTarget(r.Context(), s.store, match.ServiceID, match.EnvironmentID)
		if resolveErr != nil {
			log.Error("matched service environment could not be resolved", "service_id", match.ServiceID, "environment_id", match.EnvironmentID, "error", resolveErr)
			continue
		}
		// PrepareServiceDeploy enqueues the operation as its own last write;
		// the deploy runtime claims and runs it. A push matching several
		// service environments produces one deployment (and one enqueue)
		// per match, all independent of each other.
		job, prepareErr := services.PrepareServiceDeploy(r.Context(), s.cfg, s.store, target, "github_push", "github", strings.TrimSpace(payload.After), "")
		if prepareErr != nil {
			log.Error("failed to accept webhook deployment", "service_id", match.ServiceID, "environment_id", match.EnvironmentID, "error", prepareErr)
			continue
		}
		deploymentIDs = append(deploymentIDs, job.Deployment.ID)
	}
	if len(deploymentIDs) == 0 {
		writeJSON(w, http.StatusInternalServerError, map[string]string{
			"status": "error", "request_id": requestID, "error": "failed_to_accept_deployments",
		})
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{
		"status": "accepted", "request_id": requestID, "deployment_ids": deploymentIDs, "count": len(deploymentIDs), "mode": "async",
	})
}

func (s *server) requireManagementAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		_, ok := s.authenticateRequest(r)
		if !ok {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"status": "error", "error": "unauthorized"})
			return
		}
		next(w, r)
	}
}

type responseWriterStatus struct {
	http.ResponseWriter
	status int
}

func (rw *responseWriterStatus) WriteHeader(code int) {
	rw.status = code
	rw.ResponseWriter.WriteHeader(code)
}

func (rw *responseWriterStatus) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	hj, ok := rw.ResponseWriter.(http.Hijacker)
	if !ok {
		return nil, nil, fmt.Errorf("response writer does not implement http.Hijacker")
	}
	return hj.Hijack()
}

func (rw *responseWriterStatus) Flush() {
	if f, ok := rw.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (s *server) withRequestContext(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rid := cutText(strings.TrimSpace(r.Header.Get("X-Request-ID")), maxRequestIDLength)
		if rid == "" {
			rid = newRequestID()
		}
		ctx := reqctx.WithRequestID(r.Context(), rid)
		ctx = obs.WithStore(ctx, s.store)
		r = r.WithContext(ctx)
		start := time.Now()
		rw := &responseWriterStatus{ResponseWriter: w, status: http.StatusOK}
		next(rw, r)
		dur := time.Since(start).Milliseconds()
		method, path := cutText(r.Method, maxRequestIDLength), cutText(r.URL.Path, maxRequestPathLength)
		s.log.Info("http_request", "request_id", rid, "method", method, "path", path, "status", rw.status, "duration_ms", dur)
		if !s.keepsRequest(r, rw.status) {
			return
		}
		if rw.status >= http.StatusInternalServerError && errors.Is(r.Context().Err(), context.Canceled) {
			// The browser left before the answer, which stops the work. Nothing failed.
			return
		}
		applicationID, serviceID, environmentID := s.requestResourceScope(r.Context(), r.URL.Path)
		obs.RecordHTTPRequest(r.Context(), s.log, models.HTTPRequestRecord{
			RequestID: rid, ApplicationID: applicationID, ServiceID: serviceID, EnvironmentID: environmentID,
			Method: method, Path: path, Status: rw.status, DurationMS: dur, StartedAt: start.UTC(),
		})
	}
}

// The caller chooses these texts, so they have a limit.
const (
	maxRequestIDLength   = 64
	maxRequestPathLength = 512
)

func cutText(value string, limit int) string {
	if len(value) > limit {
		value = value[:limit]
	}
	return strings.ToValidUTF8(value, "")
}

// keepsRequest says whether a request belongs in the list of requests. Anybody
// can call the open addresses, and that must not push out the requests of the
// owner. The server log has every request.
func (s *server) keepsRequest(r *http.Request, status int) bool {
	path := r.URL.Path
	if path == s.cfg.WebhookBasePath || path == "/api/version" || !strings.HasPrefix(path, "/api/") {
		// A webhook or a sign-in that was accepted, or that failed in HostForge.
		return r.Method == http.MethodPost && (status < http.StatusBadRequest || status >= http.StatusInternalServerError)
	}
	return status != http.StatusUnauthorized
}

func (s *server) requestResourceScope(ctx context.Context, path string) (applicationID, serviceID, environmentID string) {
	parts := strings.Split(strings.Trim(path, "/"), "/")
	if len(parts) < 3 || parts[0] != "api" {
		return "", "", ""
	}
	switch parts[1] {
	case "applications":
		applicationID = parts[2]
		if len(parts) >= 5 && parts[3] == "environments" {
			environmentID = parts[4]
		}
	case "services":
		serviceID = parts[2]
		if service, err := s.store.GetService(ctx, serviceID); err == nil {
			applicationID = service.ApplicationID
		}
		if len(parts) >= 5 && parts[3] == "environments" {
			environmentID = parts[4]
		}
	case "deployments":
		if deployment, err := s.store.GetServiceDeployment(ctx, parts[2]); err == nil {
			serviceID, environmentID = deployment.ServiceID, deployment.EnvironmentID
			if service, err := s.store.GetService(ctx, serviceID); err == nil {
				applicationID = service.ApplicationID
			}
		}
	}
	return applicationID, serviceID, environmentID
}

func (s *server) requestLog(r *http.Request) *slog.Logger {
	if r == nil {
		return s.log
	}
	if id := reqctx.RequestID(r.Context()); id != "" {
		return s.log.With("request_id", id)
	}
	return s.log
}

func publicAPIError(err error, fallback string) string {
	if err == nil {
		return ""
	}
	code := services.FirstPublicCode(err)
	if code == "" || code == "internal_error" {
		return fallback
	}
	return code
}

type fixedWindowLimiter struct {
	mu     sync.Mutex
	limit  int
	window time.Duration
	byIP   map[string]fixedWindowEntry
	// swept is when the ended windows were last removed from byIP.
	swept time.Time
}

type fixedWindowEntry struct {
	start time.Time
	count int
}

func newFixedWindowLimiter(limit int, window time.Duration) *fixedWindowLimiter {
	if limit <= 0 {
		limit = 1
	}
	if window <= 0 {
		window = time.Minute
	}
	return &fixedWindowLimiter{
		limit:  limit,
		window: window,
		byIP:   make(map[string]fixedWindowEntry),
	}
}

func (l *fixedWindowLimiter) Allow(ip string, now time.Time) bool {
	key := limiterKey(ip)
	l.mu.Lock()
	defer l.mu.Unlock()
	if now.Sub(l.swept) >= l.window {
		maps.DeleteFunc(l.byIP, func(_ string, entry fixedWindowEntry) bool { return now.Sub(entry.start) >= l.window })
		l.swept = now
	}
	entry := l.byIP[key]
	if entry.start.IsZero() || now.Sub(entry.start) >= l.window {
		entry = fixedWindowEntry{start: now, count: 0}
	}
	if entry.count >= l.limit {
		l.byIP[key] = entry
		return false
	}
	entry.count++
	l.byIP[key] = entry
	return true
}

// limiterKey is what counts as one caller. One customer of a provider gets a
// whole /64 of IPv6 addresses, so all of those are one caller.
func limiterKey(ip string) string {
	address, err := netip.ParseAddr(strings.TrimSpace(ip))
	if err != nil {
		return "unknown"
	}
	address = address.Unmap().WithZone("")
	if address.Is4() {
		return address.String()
	}
	network, _ := address.Prefix(64)
	return network.String()
}

func (s *server) handleDeploymentRoutes(w http.ResponseWriter, r *http.Request) {
	trimmed := strings.TrimPrefix(r.URL.Path, "/api/deployments/")
	parts := strings.Split(strings.Trim(trimmed, "/"), "/")
	if len(parts) < 1 || strings.TrimSpace(parts[0]) == "" {
		writeJSON(w, http.StatusNotFound, map[string]string{"status": "error", "error": "route_not_found"})
		return
	}
	deploymentID := strings.TrimSpace(parts[0])
	if len(parts) == 1 && s.handleDeploymentV2Detail(w, r, deploymentID) {
		return
	}
	if len(parts) == 2 && parts[1] == "redeploy" {
		s.handleDeploymentRedeployV2(w, r, deploymentID)
		return
	}
	if len(parts) == 2 && parts[1] == "cancel" {
		s.handleDeploymentCancelV2(w, r, deploymentID)
		return
	}
	if len(parts) == 2 && parts[1] == "rollback" {
		s.handleDeploymentRollbackV2(w, r, deploymentID)
		return
	}
	switch {
	case len(parts) == 2 && parts[1] == "logs":
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
			return
		}
		s.handleDeploymentLogsTail(w, r, deploymentID)
	case len(parts) == 3 && parts[1] == "logs" && parts[2] == "live":
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"status": "error", "error": "method_not_allowed"})
			return
		}
		s.handleDeploymentLogsLive(w, r, deploymentID)
	case len(parts) == 2 && parts[1] == "steps":
		s.handleDeploymentSteps(w, r, deploymentID)
	default:
		writeJSON(w, http.StatusNotFound, map[string]string{"status": "error", "error": "route_not_found"})
	}
}

func (s *server) handleDeploymentLogsTail(w http.ResponseWriter, r *http.Request, deploymentID string) {
	deployment, err := s.store.GetDeploymentByID(r.Context(), deploymentID)
	if err != nil {
		if errorsIsNoRows(err) {
			writeJSON(w, http.StatusNotFound, map[string]string{"status": "error", "error": "deployment_not_found"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "deployment_lookup_failed"})
		return
	}
	logsPath := strings.TrimSpace(deployment.LogsPath)
	if logsPath == "" {
		writeJSON(w, http.StatusNotFound, map[string]string{"status": "error", "error": "deployment_log_not_available"})
		return
	}
	tailBytes := parseQueryInt(r, "tail_bytes", logsapi.DefaultTailBytes)
	if tailBytes > logsapi.MaxTailBytes {
		tailBytes = logsapi.MaxTailBytes
	}
	tailLines := parseQueryInt(r, "tail_lines", 0)
	content, eof, err := logsapi.TailFileWithEOF(logsPath, tailBytes, tailLines)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			writeJSON(w, http.StatusNotFound, map[string]string{"status": "error", "error": "deployment_log_not_found"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"status": "error", "error": "read_deployment_log_failed"})
		return
	}
	// JSON body carries eof when reverse proxies strip custom response headers (common in dev).
	eofMeta := strings.EqualFold(strings.TrimSpace(r.URL.Query().Get("eof_meta")), "true") ||
		strings.TrimSpace(r.URL.Query().Get("eof_meta")) == "1"
	if eofMeta {
		writeJSON(w, http.StatusOK, map[string]any{
			"eof":  eof,
			"text": string(content),
		})
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("X-Log-EOF-Offset", strconv.FormatInt(eof, 10))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(content)
}

func errorsIsNoRows(err error) bool {
	return errors.Is(err, sql.ErrNoRows)
}

func branchFromRef(ref string) (string, bool) {
	const prefix = "refs/heads/"
	if !strings.HasPrefix(ref, prefix) {
		return "", false
	}
	branch := strings.TrimSpace(strings.TrimPrefix(ref, prefix))
	if branch == "" {
		return "", false
	}
	return branch, true
}

func isZeroSHA(raw string) bool {
	sha := strings.TrimSpace(raw)
	if sha == "" {
		return true
	}
	for _, ch := range sha {
		if ch != '0' {
			return false
		}
	}
	return true
}

func normalizeRoutePath(raw string) string {
	path := strings.TrimSpace(raw)
	if path == "" {
		return "/hooks/github"
	}
	if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	return path
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	enc := json.NewEncoder(w)
	_ = enc.Encode(payload)
}

func newRequestID() string {
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("req-%d", time.Now().UTC().UnixNano())
	}
	return "req-" + hex.EncodeToString(buf)
}

func flagSet(name string) *flag.FlagSet {
	fs := flag.NewFlagSet(name, flag.ContinueOnError)
	fs.SetOutput(os.Stderr)
	return fs
}

func cfgBoolDefault(envKey string, def bool) bool {
	raw := strings.TrimSpace(os.Getenv(envKey))
	if raw == "" {
		return def
	}
	val, err := strconv.ParseBool(raw)
	if err != nil {
		return def
	}
	return val
}

func cfgIntDefault(envKey string, def int) int {
	raw := strings.TrimSpace(os.Getenv(envKey))
	if raw == "" {
		return def
	}
	val, err := strconv.Atoi(raw)
	if err != nil {
		return def
	}
	return val
}

func parseQueryInt(r *http.Request, key string, def int) int {
	raw := strings.TrimSpace(r.URL.Query().Get(key))
	if raw == "" {
		return def
	}
	val, err := strconv.Atoi(raw)
	if err != nil {
		return def
	}
	return val
}

func requestIP(r *http.Request) string {
	directIP := strings.TrimSpace(r.RemoteAddr)
	if host, _, err := net.SplitHostPort(directIP); err == nil {
		directIP = strings.TrimSpace(host)
	}
	peer := net.ParseIP(directIP)
	// Trust forwarding metadata only from the loopback proxy in front of the
	// management API. Direct clients cannot choose the CIDR used for automatic
	// database access by supplying X-Forwarded-For themselves.
	if peer != nil && peer.IsLoopback() {
		forwarded := strings.TrimSpace(r.Header.Get("X-Forwarded-For"))
		parts := strings.Split(forwarded, ",")
		for _, candidate := range parts {
			trimmed := strings.TrimSpace(candidate)
			if parsed := net.ParseIP(trimmed); parsed != nil && !parsed.IsLoopback() && !parsed.IsUnspecified() {
				return parsed.String()
			}
		}
	}
	return directIP
}

func requestCIDR(r *http.Request) string {
	clientIP := net.ParseIP(requestIP(r))
	if clientIP == nil || clientIP.IsLoopback() || clientIP.IsUnspecified() {
		return ""
	}
	if clientIP.To4() != nil {
		return clientIP.String() + "/32"
	}
	return clientIP.String() + "/128"
}
