// Package config loads HostForge paths and runtime defaults from flags and environment.
package config

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Config holds HostForge paths and runtime options for the CLI and server.
type Config struct {
	// DataDir is the root for worktrees, build outputs, and the SQLite DB (hostforge.db).
	DataDir string
	// ListenAddr is the bind address for the HTTP API (Phase 4+). Unused by the Phase 0 CLI.
	ListenAddr string
	// HostPort controls the published host port for deploy runs.
	// 0 = ephemeral, -1 = choose from configured range.
	HostPort int
	// PortStart and PortEnd define the inclusive host port range used when HostPort == -1.
	PortStart int
	PortEnd   int
	// ContainerPort is the container port the app listens on.
	ContainerPort int
	// CaddyBin is the executable used for validate/reload operations.
	CaddyBin string
	// CaddyGeneratedPath is the HostForge-managed generated Caddy config/snippet path.
	CaddyGeneratedPath string
	// CaddyControlPlanePath is the HostForge-managed control-plane Caddy snippet path.
	CaddyControlPlanePath string
	// CaddyRootConfig is the root Caddy config path for validate/reload.
	CaddyRootConfig string
	// SyncCaddy enables automatic caddy sync after successful deploy.
	SyncCaddy bool
	// PlatformDomainBase is the wildcard DNS base used for managed service URLs.
	// Example: apps.example.com can expose application environment services below that zone.
	PlatformDomainBase string
	// HealthPath is the HTTP path used to probe new containers before cutover.
	HealthPath string
	// HealthTimeoutMS is per-request health probe timeout in milliseconds.
	HealthTimeoutMS int
	// HealthRetries is the number of health probe attempts before failing deploy.
	HealthRetries int
	// HealthIntervalMS is the delay between health probe attempts in milliseconds.
	HealthIntervalMS int
	// HealthExpectedMin is the minimum accepted HTTP status code for health checks.
	HealthExpectedMin int
	// HealthExpectedMax is the maximum accepted HTTP status code for health checks.
	HealthExpectedMax int
	// WebhookBasePath is the HTTP path for receiving provider webhook POSTs.
	WebhookBasePath string
	// WebhookMaxBodyBytes is the max accepted request body size for webhook payloads.
	WebhookMaxBodyBytes int
	// WebhookAsync controls whether webhook deploys are accepted (202) and run in background.
	WebhookAsync bool
	// WebhookSecret is an optional shared secret checked on webhook requests.
	WebhookSecret string
	// APIToken is the static bearer token used for management API authentication.
	APIToken string
	// SessionSecret is the HMAC key used to sign UI session cookies.
	SessionSecret string
	// SessionCookieName is the cookie name used for UI sessions.
	SessionCookieName string
	// SessionTTLMinutes controls signed session validity duration in minutes.
	SessionTTLMinutes int
	// SessionCookieSecure toggles the Secure flag on session cookies.
	SessionCookieSecure bool
	// WebhookRateLimitPerMinute is a basic per-IP webhook request ceiling.
	WebhookRateLimitPerMinute int
	// LoginRateLimitPerMinute is a basic per-IP /auth/session POST ceiling.
	// Lower than the webhook limit: login attempts are the more directly
	// attack-relevant surface (credential stuffing / brute force).
	LoginRateLimitPerMinute int
	// ShutdownTimeoutSeconds bounds both the HTTP drain and the in-flight
	// deploy drain on SIGTERM/SIGINT. The systemd unit's TimeoutStopSec must
	// exceed this or systemd SIGKILLs through the sequence.
	ShutdownTimeoutSeconds int
	// LogsDirPath overrides where build logs are written (default: <data-dir>/logs).
	LogsDirPath string
	// RailpackEnabled enables the required Railpack/BuildKit deployment path.
	RailpackEnabled bool
	// RailpackBin and RailpackVersion identify the pinned prepare helper.
	RailpackBin     string
	RailpackVersion string
	// RailpackFrontendImage must be an immutable digest-pinned frontend image.
	RailpackFrontendImage string
	// BuildKitBin and BuildKitAddress identify the local BuildKit daemon.
	BuildKitBin     string
	BuildKitAddress string
	// RailpackArtifactsDir keeps generated plans outside source worktrees.
	RailpackArtifactsDir string
	// RailpackMinFreeDiskBytes is the free space a deploy needs before it starts.
	RailpackMinFreeDiskBytes int64
	// DatabaseMinFreeDiskBytes blocks database provisioning, backup, and restore
	// before the Docker data filesystem crosses the operator safety reserve.
	DatabaseMinFreeDiskBytes int64
	// AppContainerMemoryLimitBytes is applied to every application container.
	// Fleet-wide, not per-service (ADR-0002 §14.2) — the per-service resource
	// model is Phase 8 work. 0 disables the limit, matching Docker's own
	// "0 = unlimited" semantics.
	AppContainerMemoryLimitBytes int64
	// AppContainerCPULimitMillis is applied to every application container, in
	// millicores (1000 = 1 vCPU). 0 disables the limit.
	AppContainerCPULimitMillis int
	// AppContainerPidsLimit is applied to every application container. 0
	// disables the limit.
	AppContainerPidsLimit int64
	// DatabaseOperationConcurrency bounds concurrent persistent-resource jobs.
	DatabaseOperationConcurrency int
	// DeployConcurrency bounds concurrent deploys, run by their own
	// workers.Runtime separate from database operations (ADR-0002 phase 2).
	// lock_key already serializes builds of the same service+environment, so
	// this only buys cross-service parallelism; deploy concurrency was
	// effectively unbounded before this queue existed, so the default is 2
	// rather than 1.
	DeployConcurrency int
	// DatabaseTransferMaxPerHour bounds queued backup and restore operations.
	DatabaseTransferMaxPerHour int
	// ImageRetentionPerBinding is how many recent SUCCESS deploy images to keep
	// per service and environment, on top of anything in use or in flight.
	// Rollback rebuilds from source, so this is a churn buffer, not a
	// correctness requirement.
	ImageRetentionPerBinding int
	// ImageGCIntervalSeconds is how often the image garbage collector runs.
	// Zero disables it.
	ImageGCIntervalSeconds int
	// CaddyReconcileIntervalSeconds is the periodic tick that reconverges Caddy
	// routes even with no notify (self-healing after a failed reload or a
	// manual edit, ADR-0002 §6.2). Zero disables the periodic tick; the
	// notify-driven path still runs.
	CaddyReconcileIntervalSeconds int
	// ControlPlaneSnapshotIntervalMinutes controls how often a VACUUM INTO
	// snapshot of hostforge.db is taken (ADR-0002 §17.2), independent of
	// migrations. 0 disables the scheduled loop.
	ControlPlaneSnapshotIntervalMinutes int
	// ControlPlaneSnapshotRetentionDays bounds how long scheduled snapshots
	// (local file, remote object if uploaded, and the row) are kept.
	ControlPlaneSnapshotRetentionDays int
	// ControlPlaneSnapshotDir is where scheduled snapshots are written.
	// Defaults under DataDir. Distinct from the untracked pre-migration
	// snapshot internal/database.OpenSQLite writes next to hostforge.db.
	ControlPlaneSnapshotDir string
	// ControlPlaneSnapshotDestinationID optionally names a backup_destinations
	// row scheduled snapshots are also uploaded to. Empty means local-only.
	ControlPlaneSnapshotDestinationID string
	// DatabaseGatewaysEnabled no longer switches anything: a person turns on
	// outside access for each database. The API still reports the value, because
	// the update script of v0.9.8 and older fails when it differs from the
	// environment file, and that script checks the version it just installed.
	DatabaseGatewaysEnabled bool
	// PostgreSQLGatewayImage is a digest-pinned PgBouncer image. It defaults to
	// the one HostForge builds. PostgreSQLGatewayVersion must be at least 1.25.2.
	PostgreSQLGatewayImage   string
	PostgreSQLGatewayVersion string
	// DatabaseGatewayOperationConcurrency bounds the separate durable gateway queue.
	DatabaseGatewayOperationConcurrency int
	// PostgreSQLGatewayCertificateFile and PostgreSQLGatewayKeyFile optionally
	// point at the Caddy-issued SAN/key pair to synchronize into private generations.
	PostgreSQLGatewayCertificateFile string
	PostgreSQLGatewayKeyFile         string
	// LocalAppAddresses gives apps free ".localhost" addresses, which only open
	// on the computer that HostForge runs on. For development.
	LocalAppAddresses bool
	// DNSServerIPv4 is an explicit public IPv4 for DNS A record suggestions (overrides auto-detect).
	DNSServerIPv4 string
	// DNSServerIPv6 is an explicit public IPv6 for AAAA suggestions (overrides auto-detect).
	DNSServerIPv6 string
	// DNSDetectURL is an HTTPS endpoint returning the server's public IPv4 as plain text.
	DNSDetectURL string
	// DNSDetectIPv6URL is an optional HTTPS endpoint returning public IPv6 as plain text.
	DNSDetectIPv6URL string
	// DNSDetectTimeoutMS bounds outbound IP discovery HTTP calls.
	DNSDetectTimeoutMS int
	// DomainSyncAfterMutate runs Caddy sync after domain add/edit/delete when root config is set.
	DomainSyncAfterMutate bool
	// CaddyCertPollIntervalSec controls optional background cert observation (0 = disabled).
	CaddyCertPollIntervalSec int
	// CaddyAdminURL is the Caddy admin API base (read-only GETs), e.g. http://127.0.0.1:2019.
	CaddyAdminURL string
	// CaddyStorageRoot is optional on-disk Caddy data dir (e.g. ~/.local/share/caddy) for leaf cert scans.
	CaddyStorageRoot string
	// BootstrapEnabled enables the short-lived IP HTTPS onboarding ingress.
	BootstrapEnabled   bool
	BootstrapPublicIP  string
	BootstrapHTTPSPort int
	BootstrapExpiresAt string
}

// DataDirEnv is the environment variable overriding the default data directory.
const DataDirEnv = "HOSTFORGE_DATA_DIR"

// ListenEnv sets the API listen address (default ":8080"). Used by cmd/server in later phases.
const ListenEnv = "HOSTFORGE_LISTEN"

// HostPortEnv sets the exact host port used for deploy runs.
// 0 means ephemeral, -1 (default) means "pick from range".
const HostPortEnv = "HOSTFORGE_HOST_PORT"

// PortStartEnv and PortEndEnv define the inclusive host port range.
const (
	PortStartEnv = "HOSTFORGE_PORT_START"
	PortEndEnv   = "HOSTFORGE_PORT_END"
)

// ContainerPortEnv sets the app port inside the container.
const ContainerPortEnv = "HOSTFORGE_CONTAINER_PORT"

// MaxDeployConcurrency is the most deploys that can run at the same time.
const MaxDeployConcurrency = 8

const (
	// CaddyBinEnv overrides the caddy executable path.
	CaddyBinEnv = "HOSTFORGE_CADDY_BIN"
	// CaddyGeneratedPathEnv sets where HostForge writes generated Caddy config.
	CaddyGeneratedPathEnv = "HOSTFORGE_CADDY_GENERATED_PATH"
	// CaddyControlPlanePathEnv sets where HostForge writes the control-plane Caddy snippet.
	CaddyControlPlanePathEnv = "HOSTFORGE_CADDY_CONTROL_PLANE_PATH"
	// CaddyRootConfigEnv sets the root Caddy config used for validate/reload.
	CaddyRootConfigEnv = "HOSTFORGE_CADDY_ROOT_CONFIG"
	// SyncCaddyEnv enables post-deploy Caddy sync when set to true.
	SyncCaddyEnv = "HOSTFORGE_SYNC_CADDY"
	// PlatformDomainBaseEnv enables managed service hostnames below a wildcard DNS base.
	PlatformDomainBaseEnv = "HOSTFORGE_PLATFORM_DOMAIN_BASE"
	// HealthPathEnv configures the HTTP path used for container readiness probes.
	HealthPathEnv = "HOSTFORGE_HEALTH_PATH"
	// HealthTimeoutMSEnv sets per-request health check timeout in milliseconds.
	HealthTimeoutMSEnv = "HOSTFORGE_HEALTH_TIMEOUT_MS"
	// HealthRetriesEnv sets how many health probe attempts deploy will perform.
	HealthRetriesEnv = "HOSTFORGE_HEALTH_RETRIES"
	// HealthIntervalMSEnv sets delay between health probe attempts in milliseconds.
	HealthIntervalMSEnv = "HOSTFORGE_HEALTH_INTERVAL_MS"
	// HealthExpectedMinEnv sets the minimum accepted health status code.
	HealthExpectedMinEnv = "HOSTFORGE_HEALTH_EXPECTED_MIN"
	// HealthExpectedMaxEnv sets the maximum accepted health status code.
	HealthExpectedMaxEnv = "HOSTFORGE_HEALTH_EXPECTED_MAX"
	// WebhookBasePathEnv configures the server route path for webhook POST requests.
	WebhookBasePathEnv = "HOSTFORGE_WEBHOOK_BASE_PATH"
	// WebhookMaxBodyBytesEnv sets a max webhook payload size in bytes.
	WebhookMaxBodyBytesEnv = "HOSTFORGE_WEBHOOK_MAX_BODY_BYTES"
	// WebhookAsyncEnv enables async webhook acceptance mode (HTTP 202 + background deploy).
	WebhookAsyncEnv = "HOSTFORGE_WEBHOOK_ASYNC"
	// WebhookSecretEnv sets an optional shared-secret token for webhook requests.
	WebhookSecretEnv = "HOSTFORGE_WEBHOOK_SECRET"
	// APITokenEnv is the static management API bearer token.
	APITokenEnv = "HOSTFORGE_API_TOKEN"
	// SessionSecretEnv is the HMAC key for signing UI session cookies.
	SessionSecretEnv = "HOSTFORGE_SESSION_SECRET"
	// SessionCookieNameEnv overrides the session cookie name used by the server.
	SessionCookieNameEnv = "HOSTFORGE_SESSION_COOKIE_NAME"
	// SessionTTLMinutesEnv sets UI session lifetime in minutes.
	SessionTTLMinutesEnv = "HOSTFORGE_SESSION_TTL_MINUTES"
	// SessionCookieSecureEnv toggles the Secure flag on UI session cookies.
	SessionCookieSecureEnv = "HOSTFORGE_SESSION_COOKIE_SECURE"
	// WebhookRateLimitPerMinuteEnv sets a simple per-IP webhook rate cap.
	WebhookRateLimitPerMinuteEnv = "HOSTFORGE_WEBHOOK_RATE_LIMIT_PER_MINUTE"
	// LoginRateLimitPerMinuteEnv sets a simple per-IP /auth/session rate cap.
	LoginRateLimitPerMinuteEnv = "HOSTFORGE_LOGIN_RATE_LIMIT_PER_MINUTE"
	// ShutdownTimeoutSecondsEnv bounds graceful shutdown drain time.
	ShutdownTimeoutSecondsEnv = "HOSTFORGE_SHUTDOWN_TIMEOUT_SECONDS"
	// LogsDirEnv overrides the default logs directory under data dir.
	LogsDirEnv = "HOSTFORGE_LOGS_DIR"
	// RailpackEnabledEnv enables the required Railpack/BuildKit deployment path.
	RailpackEnabledEnv = "HOSTFORGE_RAILPACK_ENABLED"
	// RailpackBinEnv overrides the pinned Railpack prepare helper path.
	RailpackBinEnv = "HOSTFORGE_RAILPACK_BIN"
	// RailpackVersionEnv is the required helper/frontend release when enabled.
	RailpackVersionEnv = "HOSTFORGE_RAILPACK_VERSION"
	// RailpackFrontendImageEnv is a required digest-pinned BuildKit frontend image.
	RailpackFrontendImageEnv = "HOSTFORGE_RAILPACK_FRONTEND_IMAGE"
	// BuildKitBinEnv overrides the buildctl executable path.
	BuildKitBinEnv = "HOSTFORGE_BUILDKIT_BIN"
	// BuildKitAddressEnv identifies the local BuildKit daemon socket.
	BuildKitAddressEnv = "HOSTFORGE_BUILDKIT_ADDRESS"
	// RailpackArtifactsDirEnv overrides temporary generated-plan storage.
	RailpackArtifactsDirEnv = "HOSTFORGE_RAILPACK_ARTIFACTS_DIR"
	// RailpackMinFreeDiskBytesEnv blocks deploys under disk pressure.
	RailpackMinFreeDiskBytesEnv = "HOSTFORGE_RAILPACK_MIN_FREE_DISK_BYTES"
	// DatabaseMinFreeDiskBytesEnv reserves host storage for database safety.
	DatabaseMinFreeDiskBytesEnv = "HOSTFORGE_DATABASE_MIN_FREE_DISK_BYTES"
	// AppContainerMemoryLimitBytesEnv caps memory on every application container.
	AppContainerMemoryLimitBytesEnv = "HOSTFORGE_APP_CONTAINER_MEMORY_BYTES"
	// AppContainerCPULimitMillisEnv caps CPU (in millicores) on every application container.
	AppContainerCPULimitMillisEnv = "HOSTFORGE_APP_CONTAINER_CPU_MILLIS"
	// AppContainerPidsLimitEnv caps the PIDs cgroup on every application container.
	AppContainerPidsLimitEnv = "HOSTFORGE_APP_CONTAINER_PIDS_LIMIT"
	// DatabaseOperationConcurrencyEnv bounds concurrent database operation workers.
	DatabaseOperationConcurrencyEnv = "HOSTFORGE_DATABASE_OPERATION_CONCURRENCY"
	// DeployConcurrencyEnv bounds concurrent deploys.
	DeployConcurrencyEnv = "HOSTFORGE_DEPLOY_CONCURRENCY"
	// DatabaseTransferMaxPerHourEnv rate-limits backup and restore queue admission.
	DatabaseTransferMaxPerHourEnv = "HOSTFORGE_DATABASE_TRANSFER_MAX_PER_HOUR"
	// ImageRetentionPerBindingEnv sets how many recent SUCCESS deploy images to
	// keep per binding.
	ImageRetentionPerBindingEnv = "HOSTFORGE_IMAGE_RETENTION_PER_BINDING"
	// ImageGCIntervalSecondsEnv sets the image garbage collector cadence; 0
	// disables it.
	ImageGCIntervalSecondsEnv = "HOSTFORGE_IMAGE_GC_INTERVAL_SECONDS"
	// CaddyReconcileIntervalSecondsEnv sets the periodic Caddy reconcile tick;
	// 0 disables it (notify-driven reconciles still run).
	CaddyReconcileIntervalSecondsEnv = "HOSTFORGE_CADDY_RECONCILE_INTERVAL_SECONDS"
	// ControlPlaneSnapshotIntervalMinutesEnv sets the scheduled control-plane
	// snapshot interval in minutes. 0 disables the loop.
	ControlPlaneSnapshotIntervalMinutesEnv = "HOSTFORGE_CONTROL_PLANE_SNAPSHOT_INTERVAL_MINUTES"
	// ControlPlaneSnapshotRetentionDaysEnv bounds how long scheduled
	// control-plane snapshots are kept.
	ControlPlaneSnapshotRetentionDaysEnv = "HOSTFORGE_CONTROL_PLANE_SNAPSHOT_RETENTION_DAYS"
	// ControlPlaneSnapshotDirEnv overrides where scheduled control-plane
	// snapshots are written.
	ControlPlaneSnapshotDirEnv = "HOSTFORGE_CONTROL_PLANE_SNAPSHOT_DIR"
	// ControlPlaneSnapshotDestinationIDEnv optionally names a
	// backup_destinations row scheduled snapshots are uploaded to.
	ControlPlaneSnapshotDestinationIDEnv = "HOSTFORGE_CONTROL_PLANE_SNAPSHOT_DESTINATION_ID"
	// DatabaseGatewaysEnabledEnv is retired; see Config.DatabaseGatewaysEnabled.
	DatabaseGatewaysEnabledEnv = "HOSTFORGE_DATABASE_GATEWAYS_ENABLED"
	// PostgreSQLGatewayImageEnv replaces the built-in PgBouncer image.
	PostgreSQLGatewayImageEnv = "HOSTFORGE_POSTGRES_GATEWAY_IMAGE"
	// PostgreSQLGatewayVersionEnv declares the version in the pinned image.
	PostgreSQLGatewayVersionEnv = "HOSTFORGE_POSTGRES_GATEWAY_VERSION"
	// DatabaseGatewayOperationConcurrencyEnv bounds gateway workers.
	DatabaseGatewayOperationConcurrencyEnv = "HOSTFORGE_DATABASE_GATEWAY_OPERATION_CONCURRENCY"
	// PostgreSQLGatewayCertificateFileEnv and PostgreSQLGatewayKeyFileEnv identify
	// the Caddy-issued TLS material used only for the PostgreSQL gateway.
	PostgreSQLGatewayCertificateFileEnv = "HOSTFORGE_POSTGRES_GATEWAY_CERT_FILE"
	PostgreSQLGatewayKeyFileEnv         = "HOSTFORGE_POSTGRES_GATEWAY_KEY_FILE"
	// LocalAppAddressesEnv gives apps ".localhost" addresses, for development.
	LocalAppAddressesEnv = "HOSTFORGE_LOCAL_APP_ADDRESSES"
	// DNSServerIPv4Env sets a fixed IPv4 for DNS guidance (skips auto-detect when set).
	DNSServerIPv4Env = "HOSTFORGE_DNS_SERVER_IPV4"
	// DNSServerIPv6Env sets a fixed IPv6 for DNS guidance (optional).
	DNSServerIPv6Env = "HOSTFORGE_DNS_SERVER_IPV6"
	// DNSDetectURLEnv overrides the default IPv4 discovery URL (plain-text IP response).
	DNSDetectURLEnv = "HOSTFORGE_DNS_DETECT_URL"
	// DNSDetectIPv6URLEnv sets an optional IPv6 discovery URL (plain-text IP response).
	DNSDetectIPv6URLEnv = "HOSTFORGE_DNS_DETECT_IPV6_URL"
	// DNSDetectTimeoutMSEnv bounds outbound IP discovery HTTP calls.
	DNSDetectTimeoutMSEnv = "HOSTFORGE_DNS_DETECT_TIMEOUT_MS"
	// DomainSyncAfterMutateEnv toggles Caddy sync after domain CRUD API calls when root config exists.
	DomainSyncAfterMutateEnv = "HOSTFORGE_DOMAIN_SYNC_AFTER_MUTATE"
	// CaddyCertPollIntervalSecEnv sets seconds between optional cert polls (0 disables).
	CaddyCertPollIntervalSecEnv = "HOSTFORGE_CADDY_CERT_POLL_INTERVAL_SEC"
	// CaddyAdminURLEnv overrides the Caddy admin API base URL for read-only probes.
	CaddyAdminURLEnv = "HOSTFORGE_CADDY_ADMIN"
	// CaddyStorageRootEnv points at Caddy's on-disk storage root for certificate file scans.
	CaddyStorageRootEnv   = "HOSTFORGE_CADDY_STORAGE_ROOT"
	BootstrapEnabledEnv   = "HOSTFORGE_BOOTSTRAP_ENABLED"
	BootstrapPublicIPEnv  = "HOSTFORGE_BOOTSTRAP_PUBLIC_IP"
	BootstrapHTTPSPortEnv = "HOSTFORGE_BOOTSTRAP_HTTPS_PORT"
	BootstrapExpiresAtEnv = "HOSTFORGE_BOOTSTRAP_EXPIRES_AT"
	// EnvEncryptionKeyEnv is an optional base64-encoded 32-byte AES-256 key used to encrypt
	// environment variable values and GitHub App secrets at rest. When unset, secret CRUD
	// and GitHub App setup return 503.
	EnvEncryptionKeyEnv = "HOSTFORGE_ENV_ENCRYPTION_KEY"
)

// DefaultDataDir returns the default data directory (./.hostforge).
func DefaultDataDir() (string, error) {
	wd, err := os.Getwd()
	if err != nil {
		return "", err
	}
	return filepath.Join(wd, ".hostforge"), nil
}

// Load resolves DataDir from flag override, then env, then default.
func Load(dataDirFlag string) (*Config, error) {
	var dir string
	switch {
	case dataDirFlag != "":
		dir = dataDirFlag
	case os.Getenv(DataDirEnv) != "":
		dir = os.Getenv(DataDirEnv)
	default:
		var err error
		dir, err = DefaultDataDir()
		if err != nil {
			return nil, err
		}
	}
	abs, err := filepath.Abs(dir)
	if err != nil {
		return nil, fmt.Errorf("resolve data dir: %w", err)
	}
	listen := os.Getenv(ListenEnv)
	if listen == "" {
		listen = ":8080"
	}
	hostPort, err := envInt(HostPortEnv, -1)
	if err != nil {
		return nil, err
	}
	portStart, err := envInt(PortStartEnv, 20000)
	if err != nil {
		return nil, err
	}
	portEnd, err := envInt(PortEndEnv, 21000)
	if err != nil {
		return nil, err
	}
	containerPort, err := envInt(ContainerPortEnv, 3000)
	if err != nil {
		return nil, err
	}
	caddyBin := strings.TrimSpace(os.Getenv(CaddyBinEnv))
	if caddyBin == "" {
		caddyBin = "caddy"
	}
	caddyGeneratedPath := strings.TrimSpace(os.Getenv(CaddyGeneratedPathEnv))
	if caddyGeneratedPath == "" {
		caddyGeneratedPath = filepath.Join(abs, "caddy", "hostforge.caddy")
	}
	caddyControlPlanePath := strings.TrimSpace(os.Getenv(CaddyControlPlanePathEnv))
	if caddyControlPlanePath == "" {
		caddyControlPlanePath = filepath.Join(filepath.Dir(caddyGeneratedPath), "control-plane.caddy")
	}
	caddyRootConfig := strings.TrimSpace(os.Getenv(CaddyRootConfigEnv))
	syncCaddy, err := envBool(SyncCaddyEnv, false)
	if err != nil {
		return nil, err
	}
	healthPath := strings.TrimSpace(os.Getenv(HealthPathEnv))
	if healthPath == "" {
		healthPath = "/"
	}
	healthTimeoutMS, err := envInt(HealthTimeoutMSEnv, 3000)
	if err != nil {
		return nil, err
	}
	healthRetries, err := envInt(HealthRetriesEnv, 10)
	if err != nil {
		return nil, err
	}
	healthIntervalMS, err := envInt(HealthIntervalMSEnv, 1000)
	if err != nil {
		return nil, err
	}
	healthExpectedMin, err := envInt(HealthExpectedMinEnv, 200)
	if err != nil {
		return nil, err
	}
	healthExpectedMax, err := envInt(HealthExpectedMaxEnv, 399)
	if err != nil {
		return nil, err
	}
	webhookBasePath := strings.TrimSpace(os.Getenv(WebhookBasePathEnv))
	if webhookBasePath == "" {
		webhookBasePath = "/hooks/github"
	}
	webhookMaxBodyBytes, err := envInt(WebhookMaxBodyBytesEnv, 1_048_576)
	if err != nil {
		return nil, err
	}
	webhookAsync, err := envBool(WebhookAsyncEnv, false)
	if err != nil {
		return nil, err
	}
	webhookSecret := strings.TrimSpace(os.Getenv(WebhookSecretEnv))
	apiToken := strings.TrimSpace(os.Getenv(APITokenEnv))
	sessionSecret := strings.TrimSpace(os.Getenv(SessionSecretEnv))
	sessionCookieName := strings.TrimSpace(os.Getenv(SessionCookieNameEnv))
	if sessionCookieName == "" {
		sessionCookieName = "hostforge_session"
	}
	sessionTTLMinutes, err := envInt(SessionTTLMinutesEnv, 720)
	if err != nil {
		return nil, err
	}
	sessionCookieSecure, err := envBool(SessionCookieSecureEnv, false)
	if err != nil {
		return nil, err
	}
	webhookRateLimitPerMinute, err := envInt(WebhookRateLimitPerMinuteEnv, 60)
	if err != nil {
		return nil, err
	}
	loginRateLimitPerMinute, err := envInt(LoginRateLimitPerMinuteEnv, 20)
	if err != nil {
		return nil, err
	}
	shutdownTimeoutSeconds, err := envInt(ShutdownTimeoutSecondsEnv, 30)
	if err != nil {
		return nil, err
	}
	logsDirPath := strings.TrimSpace(os.Getenv(LogsDirEnv))
	railpackEnabled, err := envBool(RailpackEnabledEnv, true)
	if err != nil {
		return nil, err
	}
	railpackBin := strings.TrimSpace(os.Getenv(RailpackBinEnv))
	if railpackBin == "" {
		railpackBin = "railpack"
	}
	railpackVersion := strings.TrimSpace(os.Getenv(RailpackVersionEnv))
	buildKitBin := strings.TrimSpace(os.Getenv(BuildKitBinEnv))
	if buildKitBin == "" {
		buildKitBin = "buildctl"
	}
	buildKitAddress := strings.TrimSpace(os.Getenv(BuildKitAddressEnv))
	if buildKitAddress == "" {
		buildKitAddress = "unix:///run/buildkit/buildkitd.sock"
	}
	railpackFrontendImage := strings.TrimSpace(os.Getenv(RailpackFrontendImageEnv))
	railpackArtifactsDir := strings.TrimSpace(os.Getenv(RailpackArtifactsDirEnv))
	if railpackArtifactsDir == "" {
		railpackArtifactsDir = filepath.Join(abs, "railpack")
	}
	railpackMinFreeDiskBytes, err := envInt64(RailpackMinFreeDiskBytesEnv, 10*1024*1024*1024)
	if err != nil {
		return nil, err
	}
	databaseMinFreeDiskBytes, err := envInt64(DatabaseMinFreeDiskBytesEnv, 5*1024*1024*1024)
	if err != nil {
		return nil, err
	}
	appContainerMemoryLimitBytes, err := envInt64(AppContainerMemoryLimitBytesEnv, 512*1024*1024)
	if err != nil {
		return nil, err
	}
	if appContainerMemoryLimitBytes < 0 {
		return nil, fmt.Errorf("%s must be >= 0 (0 disables the limit)", AppContainerMemoryLimitBytesEnv)
	}
	appContainerCPULimitMillis, err := envInt(AppContainerCPULimitMillisEnv, 1000)
	if err != nil {
		return nil, err
	}
	if appContainerCPULimitMillis < 0 {
		return nil, fmt.Errorf("%s must be >= 0 (0 disables the limit)", AppContainerCPULimitMillisEnv)
	}
	appContainerPidsLimit, err := envInt64(AppContainerPidsLimitEnv, 512)
	if err != nil {
		return nil, err
	}
	if appContainerPidsLimit < 0 {
		return nil, fmt.Errorf("%s must be >= 0 (0 disables the limit)", AppContainerPidsLimitEnv)
	}
	databaseOperationConcurrency, err := envInt(DatabaseOperationConcurrencyEnv, 1)
	if err != nil {
		return nil, err
	}
	if databaseOperationConcurrency < 1 || databaseOperationConcurrency > 8 {
		return nil, fmt.Errorf("%s must be between 1 and 8", DatabaseOperationConcurrencyEnv)
	}
	deployConcurrency, err := envInt(DeployConcurrencyEnv, 2)
	if err != nil {
		return nil, err
	}
	if deployConcurrency < 1 || deployConcurrency > MaxDeployConcurrency {
		return nil, fmt.Errorf("%s must be between 1 and %d", DeployConcurrencyEnv, MaxDeployConcurrency)
	}
	databaseTransferMaxPerHour, err := envInt(DatabaseTransferMaxPerHourEnv, 60)
	if err != nil {
		return nil, err
	}
	if databaseTransferMaxPerHour < 1 || databaseTransferMaxPerHour > 10000 {
		return nil, fmt.Errorf("%s must be between 1 and 10000", DatabaseTransferMaxPerHourEnv)
	}
	controlPlaneSnapshotIntervalMinutes, err := envInt(ControlPlaneSnapshotIntervalMinutesEnv, 360)
	if err != nil {
		return nil, err
	}
	if controlPlaneSnapshotIntervalMinutes < 0 {
		return nil, fmt.Errorf("%s must be >= 0 (0 disables the loop)", ControlPlaneSnapshotIntervalMinutesEnv)
	}
	controlPlaneSnapshotRetentionDays, err := envInt(ControlPlaneSnapshotRetentionDaysEnv, 14)
	if err != nil {
		return nil, err
	}
	if controlPlaneSnapshotRetentionDays < 1 || controlPlaneSnapshotRetentionDays > 3650 {
		return nil, fmt.Errorf("%s must be between 1 and 3650", ControlPlaneSnapshotRetentionDaysEnv)
	}
	imageRetentionPerBinding, err := envInt(ImageRetentionPerBindingEnv, 3)
	if err != nil {
		return nil, err
	}
	if imageRetentionPerBinding < 0 || imageRetentionPerBinding > 1000 {
		return nil, fmt.Errorf("%s must be between 0 and 1000", ImageRetentionPerBindingEnv)
	}
	imageGCIntervalSeconds, err := envInt(ImageGCIntervalSecondsEnv, 3600)
	if err != nil {
		return nil, err
	}
	if imageGCIntervalSeconds < 0 {
		return nil, fmt.Errorf("%s must be >= 0 (0 disables the loop)", ImageGCIntervalSecondsEnv)
	}
	caddyReconcileIntervalSeconds, err := envInt(CaddyReconcileIntervalSecondsEnv, 30)
	if err != nil {
		return nil, err
	}
	if caddyReconcileIntervalSeconds < 0 {
		return nil, fmt.Errorf("%s must be >= 0 (0 disables the periodic tick)", CaddyReconcileIntervalSecondsEnv)
	}
	controlPlaneSnapshotDir := strings.TrimSpace(os.Getenv(ControlPlaneSnapshotDirEnv))
	if controlPlaneSnapshotDir == "" {
		controlPlaneSnapshotDir = filepath.Join(abs, "control-plane-snapshots")
	}
	controlPlaneSnapshotDestinationID := strings.TrimSpace(os.Getenv(ControlPlaneSnapshotDestinationIDEnv))
	databaseGatewaysEnabled, err := envBool(DatabaseGatewaysEnabledEnv, false)
	if err != nil {
		return nil, err
	}
	databaseGatewayOperationConcurrency, err := envInt(DatabaseGatewayOperationConcurrencyEnv, 1)
	if err != nil {
		return nil, err
	}
	if databaseGatewayOperationConcurrency < 1 || databaseGatewayOperationConcurrency > 4 {
		return nil, fmt.Errorf("%s must be between 1 and 4", DatabaseGatewayOperationConcurrencyEnv)
	}
	postgresqlGatewayImage := strings.TrimSpace(os.Getenv(PostgreSQLGatewayImageEnv))
	postgresqlGatewayVersion := strings.TrimSpace(os.Getenv(PostgreSQLGatewayVersionEnv))
	if postgresqlGatewayImage == "" {
		postgresqlGatewayImage, postgresqlGatewayVersion = defaultPostgreSQLGatewayImage, defaultPostgreSQLGatewayVersion
	}
	postgresqlGatewayCertificateFile := expandUserPath(strings.TrimSpace(os.Getenv(PostgreSQLGatewayCertificateFileEnv)))
	postgresqlGatewayKeyFile := expandUserPath(strings.TrimSpace(os.Getenv(PostgreSQLGatewayKeyFileEnv)))
	localAppAddresses, err := envBool(LocalAppAddressesEnv, false)
	if err != nil {
		return nil, err
	}
	dnsServerIPv4 := strings.TrimSpace(os.Getenv(DNSServerIPv4Env))
	dnsServerIPv6 := strings.TrimSpace(os.Getenv(DNSServerIPv6Env))
	dnsDetectURL := strings.TrimSpace(os.Getenv(DNSDetectURLEnv))
	if dnsDetectURL == "" {
		dnsDetectURL = "https://api.ipify.org"
	}
	dnsDetectIPv6URL := strings.TrimSpace(os.Getenv(DNSDetectIPv6URLEnv))
	if dnsDetectIPv6URL == "" {
		dnsDetectIPv6URL = "https://api64.ipify.org"
	}
	dnsDetectTimeoutMS, err := envInt(DNSDetectTimeoutMSEnv, 2500)
	if err != nil {
		return nil, err
	}
	domainSyncAfterMutate, err := envBool(DomainSyncAfterMutateEnv, true)
	if err != nil {
		return nil, err
	}
	caddyCertPollIntervalSec, err := envInt(CaddyCertPollIntervalSecEnv, 0)
	if err != nil {
		return nil, err
	}
	caddyAdminURL := strings.TrimSpace(os.Getenv(CaddyAdminURLEnv))
	if caddyAdminURL == "" {
		caddyAdminURL = "http://127.0.0.1:2019"
	}
	caddyStorageRoot := expandUserPath(strings.TrimSpace(os.Getenv(CaddyStorageRootEnv)))
	bootstrapEnabled, err := envBool(BootstrapEnabledEnv, false)
	if err != nil {
		return nil, err
	}
	bootstrapPort, err := envInt(BootstrapHTTPSPortEnv, 443)
	if err != nil {
		return nil, err
	}
	return &Config{
		DataDir:                             abs,
		ListenAddr:                          listen,
		HostPort:                            hostPort,
		PortStart:                           portStart,
		PortEnd:                             portEnd,
		ContainerPort:                       containerPort,
		CaddyBin:                            caddyBin,
		CaddyGeneratedPath:                  caddyGeneratedPath,
		CaddyControlPlanePath:               caddyControlPlanePath,
		CaddyRootConfig:                     caddyRootConfig,
		SyncCaddy:                           syncCaddy,
		PlatformDomainBase:                  strings.Trim(strings.ToLower(strings.TrimSpace(os.Getenv(PlatformDomainBaseEnv))), "."),
		HealthPath:                          healthPath,
		HealthTimeoutMS:                     healthTimeoutMS,
		HealthRetries:                       healthRetries,
		HealthIntervalMS:                    healthIntervalMS,
		HealthExpectedMin:                   healthExpectedMin,
		HealthExpectedMax:                   healthExpectedMax,
		WebhookBasePath:                     webhookBasePath,
		WebhookMaxBodyBytes:                 webhookMaxBodyBytes,
		WebhookAsync:                        webhookAsync,
		WebhookSecret:                       webhookSecret,
		APIToken:                            apiToken,
		SessionSecret:                       sessionSecret,
		SessionCookieName:                   sessionCookieName,
		SessionTTLMinutes:                   sessionTTLMinutes,
		SessionCookieSecure:                 sessionCookieSecure,
		WebhookRateLimitPerMinute:           webhookRateLimitPerMinute,
		LoginRateLimitPerMinute:             loginRateLimitPerMinute,
		ShutdownTimeoutSeconds:              shutdownTimeoutSeconds,
		LogsDirPath:                         logsDirPath,
		RailpackEnabled:                     railpackEnabled,
		RailpackBin:                         railpackBin,
		RailpackVersion:                     railpackVersion,
		RailpackFrontendImage:               railpackFrontendImage,
		BuildKitBin:                         buildKitBin,
		BuildKitAddress:                     buildKitAddress,
		RailpackArtifactsDir:                railpackArtifactsDir,
		RailpackMinFreeDiskBytes:            railpackMinFreeDiskBytes,
		DatabaseMinFreeDiskBytes:            databaseMinFreeDiskBytes,
		AppContainerMemoryLimitBytes:        appContainerMemoryLimitBytes,
		AppContainerCPULimitMillis:          appContainerCPULimitMillis,
		AppContainerPidsLimit:               appContainerPidsLimit,
		DatabaseOperationConcurrency:        databaseOperationConcurrency,
		DeployConcurrency:                   deployConcurrency,
		DatabaseTransferMaxPerHour:          databaseTransferMaxPerHour,
		ImageRetentionPerBinding:            imageRetentionPerBinding,
		ImageGCIntervalSeconds:              imageGCIntervalSeconds,
		CaddyReconcileIntervalSeconds:       caddyReconcileIntervalSeconds,
		ControlPlaneSnapshotIntervalMinutes: controlPlaneSnapshotIntervalMinutes,
		ControlPlaneSnapshotRetentionDays:   controlPlaneSnapshotRetentionDays,
		ControlPlaneSnapshotDir:             controlPlaneSnapshotDir,
		ControlPlaneSnapshotDestinationID:   controlPlaneSnapshotDestinationID,
		DatabaseGatewaysEnabled:             databaseGatewaysEnabled,
		PostgreSQLGatewayImage:              postgresqlGatewayImage,
		PostgreSQLGatewayVersion:            postgresqlGatewayVersion,
		DatabaseGatewayOperationConcurrency: databaseGatewayOperationConcurrency,
		PostgreSQLGatewayCertificateFile:    postgresqlGatewayCertificateFile,
		PostgreSQLGatewayKeyFile:            postgresqlGatewayKeyFile,
		LocalAppAddresses:                   localAppAddresses,
		DNSServerIPv4:                       dnsServerIPv4,
		DNSServerIPv6:                       dnsServerIPv6,
		DNSDetectURL:                        dnsDetectURL,
		DNSDetectIPv6URL:                    dnsDetectIPv6URL,
		DNSDetectTimeoutMS:                  dnsDetectTimeoutMS,
		DomainSyncAfterMutate:               domainSyncAfterMutate,
		CaddyCertPollIntervalSec:            caddyCertPollIntervalSec,
		CaddyAdminURL:                       caddyAdminURL,
		CaddyStorageRoot:                    caddyStorageRoot,
		BootstrapEnabled:                    bootstrapEnabled,
		BootstrapPublicIP:                   strings.TrimSpace(os.Getenv(BootstrapPublicIPEnv)),
		BootstrapHTTPSPort:                  bootstrapPort,
		BootstrapExpiresAt:                  strings.TrimSpace(os.Getenv(BootstrapExpiresAtEnv)),
	}, nil
}

// expandUserPath replaces a leading "~" or "~/" with the current user's home directory.
func expandUserPath(p string) string {
	if p == "" {
		return ""
	}
	if p == "~" {
		if h, err := os.UserHomeDir(); err == nil {
			return h
		}
		return p
	}
	if strings.HasPrefix(p, "~/") {
		if h, err := os.UserHomeDir(); err == nil {
			return filepath.Join(h, strings.TrimPrefix(p, "~/"))
		}
	}
	return filepath.Clean(p)
}

// WorktreesDir returns the directory for git worktrees.
func (c *Config) WorktreesDir() string {
	return filepath.Join(c.DataDir, "worktrees")
}

// BuildsDir returns the retained build artifact directory.
func (c *Config) BuildsDir() string {
	return filepath.Join(c.DataDir, "builds")
}

// DBPath returns the SQLite control-plane database path.
func (c *Config) DBPath() string {
	return filepath.Join(c.DataDir, "hostforge.db")
}

// LogsDir returns the directory for build/deployment log files.
func (c *Config) LogsDir() string {
	if strings.TrimSpace(c.LogsDirPath) != "" {
		return c.LogsDirPath
	}
	return filepath.Join(c.DataDir, "logs")
}

func envInt(key string, def int) (int, error) {
	raw := os.Getenv(key)
	if raw == "" {
		return def, nil
	}
	val, err := strconv.Atoi(raw)
	if err != nil {
		return 0, fmt.Errorf("%s must be an integer: %w", key, err)
	}
	return val, nil
}

func envBool(key string, def bool) (bool, error) {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return def, nil
	}
	val, err := strconv.ParseBool(raw)
	if err != nil {
		return false, fmt.Errorf("%s must be a boolean: %w", key, err)
	}
	return val, nil
}

func envInt64(key string, def int64) (int64, error) {
	raw := os.Getenv(key)
	if raw == "" {
		return def, nil
	}
	val, err := strconv.ParseInt(raw, 10, 64)
	if err != nil {
		return 0, fmt.Errorf("%s must be an integer: %w", key, err)
	}
	return val, nil
}

// RuntimeDefaults returns runtime port settings resolved from env with built-in defaults.
func RuntimeDefaults() (hostPort, portStart, portEnd, containerPort int, err error) {
	hostPort, err = envInt(HostPortEnv, -1)
	if err != nil {
		return 0, 0, 0, 0, err
	}
	portStart, err = envInt(PortStartEnv, 20000)
	if err != nil {
		return 0, 0, 0, 0, err
	}
	portEnd, err = envInt(PortEndEnv, 21000)
	if err != nil {
		return 0, 0, 0, 0, err
	}
	containerPort, err = envInt(ContainerPortEnv, 3000)
	if err != nil {
		return 0, 0, 0, 0, err
	}
	return hostPort, portStart, portEnd, containerPort, nil
}

// HealthDefaults returns deploy health-check settings resolved from env with defaults.
func HealthDefaults() (path string, timeoutMS, retries, intervalMS, expectedMin, expectedMax int, err error) {
	path = strings.TrimSpace(os.Getenv(HealthPathEnv))
	if path == "" {
		path = "/"
	}
	timeoutMS, err = envInt(HealthTimeoutMSEnv, 3000)
	if err != nil {
		return "", 0, 0, 0, 0, 0, err
	}
	retries, err = envInt(HealthRetriesEnv, 10)
	if err != nil {
		return "", 0, 0, 0, 0, 0, err
	}
	intervalMS, err = envInt(HealthIntervalMSEnv, 1000)
	if err != nil {
		return "", 0, 0, 0, 0, 0, err
	}
	expectedMin, err = envInt(HealthExpectedMinEnv, 200)
	if err != nil {
		return "", 0, 0, 0, 0, 0, err
	}
	expectedMax, err = envInt(HealthExpectedMaxEnv, 399)
	if err != nil {
		return "", 0, 0, 0, 0, 0, err
	}
	return path, timeoutMS, retries, intervalMS, expectedMin, expectedMax, nil
}
