import { readServerDate } from "@/server-clock"

export class APIError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
    public fields?: Record<string, string>,
    public details?: Record<string, unknown>,
  ) {
    super(message || code)
    this.name = "APIError"
  }
}

type APIErrorPayload = {
  status?: "error"
  error?: string
  message?: string
  fields?: Record<string, string>
  [key: string]: unknown
}

export const unauthorizedEvent = "hostforge:unauthorized"

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  })
  readServerDate(response.headers)
  const payload = response.status === 204 ? null : await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 401 && typeof window !== "undefined") {
      window.dispatchEvent(new Event(unauthorizedEvent))
    }
    const error = (payload || {}) as APIErrorPayload
    throw new APIError(response.status, error.error || "request_failed", error.message, error.fields, error)
  }
  return payload as T
}

export type ApplicationDTO = {
  id: string
  name: string
  description: string
  archived: boolean
  created_at: string
  updated_at: string
  environment_health?: Array<{ environment_id: string; name: string; kind: string; service_count: number; configured_count?: number; running_count: number; status: "empty" | "healthy" | "degraded" }>
  service_count?: number
  healthy_service_count?: number
  domain_count?: number
  latest_deployment?: DeploymentDTO
}

export type EnvironmentDTO = {
  id: string
  application_id: string
  name: string
  slug: string
  kind: "production" | "staging"
  created_at: string
  updated_at: string
}

export type ServiceDTO = {
  id: string
  application_id: string
  service_type: "application" | "database"
  name: string
  repo_url: string
  stack_kind?: string
  stack_label?: string
  github_installation_id: number
  root_directory: string
  runtime: string
  install_cmd: string
  build_cmd: string
  start_cmd: string
  /** Runs once in each new version, before it goes live. */
  pre_deploy_command: string
  internal_port: number
  health_check_path: string
  /** The part of a Compose app that gets the address. Empty means that HostForge picks it. */
  public_part: string
  /** Its Compose file, from the root folder. Empty means that HostForge looks for the usual names. */
  compose_file: string
  created_at: string
  updated_at: string
}

/** A folder of an app that keeps its files after a deploy. */
export type StorageFolderDTO = {
  id: string
  path: string
  created_at: string
  service_id: string
  service_name: string
  application_id: string
  application_name: string
  /** Where the settings of the app open. */
  environment_id: string
  /** The environments that have the folder. Others get it with their next deploy. */
  volumes: Array<{ environment_id: string; environment_name: string; size_bytes?: number }>
}

export type DatabaseEngineDTO = {
  id: "postgresql" | "mysql" | "mariadb" | "mongodb" | "redis" | "valkey"
  name: string
  description: string
  category: "Relational" | "Document" | "Key-value"
  versions: Array<{ version: string; default: boolean; provisioning_available: boolean }>
  internal_port: number
  connection_variable: string
  minimum_memory_bytes: number
}

export type DatabaseResourcePresetDTO = {
  id: "development" | "standard" | "performance" | "custom"
  name: string
  description: string
  cpu_limit_millis: number
  memory_limit_bytes: number
}

export type DatabaseInstanceDTO = {
  id: string
  service_id: string
  environment_id: string
  engine_version: string
  docker_container_id?: string
  network_alias: string
  internal_port: number
  volume_name: string
  resource_preset: string
  cpu_limit_millis: number
  memory_limit_bytes: number
  desired_state: "running" | "stopped" | "deleted"
  status: "provisioning" | "starting" | "healthy" | "unhealthy" | "stopping" | "stopped" | "failed" | "deleted" | "purging"
  health_message?: string
	storage_used_bytes?: number
	storage_checked_at?: string
  purge_after?: string
  created_at: string
  updated_at: string
}

export type DatabaseOperationDTO = {
  id: string
  service_id: string
  database_instance_id?: string
  operation_type: "provision" | "start" | "stop" | "restart" | "backup" | "restore" | "rotate_credentials" | "delete" | "restore_deleted" | "purge" | "upgrade"
  status: "queued" | "running" | "success" | "failed" | "cancelled"
  progress_step: string
  progress_percent: number
  error_code?: string
  error_message?: string
  created_at: string
  updated_at: string
}

export type DatabaseGatewayEndpointDTO = {
  engine: string
  hostname: string
  port: number
  image_ref?: string
  image_version?: string
  container_name: string
  docker_container_id?: string
  ingress_network_name: string
  desired_status: "active" | "absent" | "deleting"
  observed_status: "absent" | "provisioning" | "active" | "degraded" | "failed" | "deleting"
  certificate_fingerprint?: string
  certificate_expires_at?: string
  certificate_synced_at?: string
  desired_config_generation: number
  rendered_config_generation: number
  applied_config_generation: number
  last_error_code?: string
  last_error_message?: string
  created_at: string
  updated_at: string
}

export type DatabaseGatewayRouteDTO = {
  id: string
  engine: string
  database_instance_id: string
  route_alias: string
  backend_alias: string
  link_network_name: string
  desired_status: string
  observed_status: string
  route_backend_limit: number
  credential_backend_limit: number
  last_error_code?: string
  last_error_message?: string
  created_at: string
  updated_at: string
}

export type DatabaseExternalCredentialDTO = {
  id: string
  connection_id: string
  username: string
  generation: number
  state: "active" | "grace" | "revoked"
  grace_deadline?: string
  last_used_at?: string
  revoked_at?: string
  created_at: string
  updated_at: string
}

export type DatabaseExternalConnectionDTO = {
  id: string
  route_id: string
  name: string
  permission_profile: "read_only" | "read_write" | "migration"
  cidrs: string[]
  expires_at?: string
  status: "pending" | "active" | "rotating" | "disabled" | "expired" | "revoking" | "revoked" | "failed"
  current_generation: number
  client_connection_limit: number
  last_used_at?: string
  last_error_code?: string
  last_error_message?: string
  credentials?: DatabaseExternalCredentialDTO[]
  created_at: string
  updated_at: string
}

export type DatabaseGatewayOperationDTO = {
  id: string
  engine: string
  route_id?: string
  connection_id?: string
  credential_id?: string
  operation_type: "provision_gateway" | "teardown_gateway" | "create_connection" | "update_connection" | "disable_connection" | "enable_connection" | "rotate_connection" | "revoke_connection" | "retire_credential" | "expire_connection" | "reconcile_route"
  status: "queued" | "running" | "success" | "failed"
  progress_step: string
  progress_percent: number
  requested_grace_period_hours: number
  error_code?: string
  error_message?: string
  attempt_count: number
  created_at: string
  updated_at: string
}

export type DatabaseExternalAccessDTO = {
  adapter_available: boolean
  engine: string
  client_ip?: string
  external_access: {
    instance: DatabaseInstanceDTO
    gateway?: DatabaseGatewayEndpointDTO
    route?: DatabaseGatewayRouteDTO
    connections: DatabaseExternalConnectionDTO[]
  }
}

export type DatabaseExternalCredentialRevealDTO = {
  username: string
  password: string
  database_alias: string
  hostname: string
  port: number
  sslmode: "verify-full"
  url: string
  generation: number
}

export type DatabaseCredentialMetadataDTO = {
  database_instance_id: string
  database_name: string
  username: string
  generation: number
  rotated_at?: string
  created_at: string
  updated_at: string
}

export type DatabaseMetricDTO = {
  cpu_percent: number
  memory_bytes: number
  network_rx_bytes: number
  network_tx_bytes: number
  sampled_at: string
}

export type DatabaseUpgradePreflightDTO = {
  available: boolean
  ready: boolean
  reason: string
  engine_version: string
  current_image_ref: string
  target_image_ref: string
  backup_max_age_hours: number
  latest_backup?: DatabaseBackupDTO
}

export type BackupDestinationDTO = {
  id: string
  name: string
  provider: "r2" | "s3"
  endpoint: string
  region: string
  bucket: string
  object_prefix: string
  path_style: boolean
  server_side_encryption?: "" | "AES256" | "aws:kms"
  sse_kms_key_id?: string
  last_test_status: "" | "success" | "failed"
  last_test_message?: string
  last_tested_at?: string
  created_at: string
  updated_at: string
}

export type DatabaseBackupPolicyDTO = {
  database_instance_id: string
  destination_id: string
  enabled: boolean
  schedule: string
  timezone: string
  retention_days: number
  last_scheduled_at?: string
  next_scheduled_at?: string
  created_at: string
  updated_at: string
}

export type DatabaseBackupDTO = {
  id: string
  database_instance_id: string
  destination_id?: string
  status: "queued" | "running" | "success" | "failed" | "cancelled" | "deleting"
  trigger_kind: "manual" | "scheduled" | "safety"
  object_key?: string
  archive_format?: string
  checksum?: string
  compressed_size: number
  engine: "postgresql" | "mysql" | "mariadb" | "mongodb" | "redis" | "valkey"
  database_name: string
  engine_version: string
  error_code?: string
  completed_at?: string
  expires_at?: string
  /** The delete that waits for this backup. */
  delete_operation_id?: string
  created_at: string
  updated_at: string
}

/** A backup of a database that is gone, with the names from before. */
export type DeletedDatabaseBackupDTO = DatabaseBackupDTO & { service_name: string; application_id: string; application_name: string; environment_id: string; environment_name: string }

/** One database in one environment, for a list of all of them. */
export type ListedDatabaseDTO = {
  instance_id: string
  service_id: string
  service_name: string
  engine: string
  engine_version: string
  application_id: string
  application_name: string
  environment_id: string
  environment_name: string
  desired_state: DatabaseInstanceDTO["desired_state"]
  status: DatabaseInstanceDTO["status"]
  storage_used_bytes: number
  created_at: string
  /** The work that runs now, or that runs next. */
  current_operation?: DatabaseOperationDTO["operation_type"]
  /** The newest one, also when it failed. */
  last_backup?: Pick<DatabaseBackupDTO, "status" | "created_at">
  /** Missing when no schedule is on. */
  backup_schedule?: string
  backup_timezone?: string
  /** The name of the storage. */
  backup_destination?: string
  next_backup_at?: string
  outside_access: boolean
}

export type FileBackupScheduleDTO = { destination_id: string; enabled: boolean; schedule: string; timezone: string; retention_days: number; next_scheduled_at?: string }

/** One backup of all folders of an app in one environment. The names are from when it was made. */
export type FileBackupDTO = {
  id: string
  service_id: string
  service_name: string
  application_id: string
  application_name: string
  environment_id: string
  environment_name: string
  destination_id: string
  status: Exclude<DatabaseBackupDTO["status"], "cancelled">
  trigger_kind: DatabaseBackupDTO["trigger_kind"]
  folders: string[]
  /** The size of the files. The bucket has them compressed. */
  files_size: number
  stored_size: number
  error_code?: string
  expires_at?: string
  created_at: string
}

export type FileRestoreDTO = {
  id: string
  backup_id: string
  safety_backup_id: string
  status: "queued" | "running" | "success" | "failed" | "cancelled"
  step: string
  error_code?: string
  backup_created_at: string
  created_at: string
}

/** A folder without a size was not measured in time. */
export type FileFolderDTO = { path: string; size_bytes?: number }

/** One run of a scheduled job. A time that is not known is the year 1. */
export type ScheduledJobRunDTO = {
  id: string
  job_id: string
  command: string
  trigger_kind: "manual" | "scheduled"
  status: "queued" | "running" | "success" | "failed" | "cancelled"
  error_code?: string
  exit_code?: number
  created_at: string
  started_at: string
  completed_at: string
}

/** What the form of a job saves. */
export type ScheduledJobInput = { name: string; command: string; schedule: string; timezone: string; timeout_minutes: number; enabled: boolean }

/** A command that an app runs at fixed times in one environment. */
export type ScheduledJobDTO = ScheduledJobInput & {
  id: string
  service_id: string
  service_name: string
  application_id: string
  application_name: string
  environment_id: string
  environment_name: string
  /** The last run that ended by itself failed. */
  failing: boolean
  next_run_at: string
  last_run: ScheduledJobRunDTO | null
}

/** One app in one environment that has files to back up. */
export type AppWithFilesDTO = {
  service_id: string
  service_name: string
  application_id: string
  application_name: string
  environment_id: string
  environment_name: string
  folders: FileFolderDTO[]
  last_backup?: Pick<FileBackupDTO, "status" | "created_at">
  backup_schedule?: string
  backup_timezone?: string
  backup_destination?: string
  next_backup_at?: string
}

/** An app that has the address of a database in its variables. */
export type DatabaseUserDTO = { service_id: string; service_name: string; application_id: string; application_name: string; environment_id: string; environment_name: string }

export type ServiceEnvironmentDTO = {
  service_id: string
  environment_id: string
  branch: string
  auto_deploy: boolean
  active_deployment_id: string
  desired_state: "running" | "stopped"
  created_at: string
  updated_at: string
}

/** What Docker says the app does now. Missing when Docker does not answer. */
/** What HostForge would run for the Compose file of a repository. */
export type ComposeDTO = {
  /** Empty when there is no Compose file. */
  file: string
  parts: ComposePartDTO[]
  /** The part that most likely wants the address. */
  public_part: string
  /** Variables that the file uses and that have no value in it. */
  needs: string[]
  problems: { line?: number; part?: string; message: string }[]
}

export type ComposePartDTO = {
  name: string
  /** Empty for a part that comes from the code. */
  image: string
  /** Folders that keep their files after a deploy. */
  keeps: string[]
  ports: number[]
  /** It does its work and stops, such as a migration. */
  ends: boolean
}

/** One running part of an app that runs with Docker Compose. */
export type AppPartDTO = { name: string; public: boolean; status: string; runtime?: AppRuntimeDTO }

export type AppRuntimeDTO = {
  /** Only a part of a Compose app can finish. */
  state: "running" | "crashing" | "stopped" | "missing" | "finished"
  restarts: number
  exit_code?: number
  out_of_memory?: boolean
}

export type ServiceEnvironmentStateDTO = ServiceEnvironmentDTO & {
  environment_name?: string
  environment_kind?: string
  active_deployment?: DeploymentDTO
  current_container?: { id: string; docker_container_id: string; internal_port: number; host_port: number; status: string; updated_at: string; runtime?: AppRuntimeDTO; parts?: AppPartDTO[]; part_down?: string }
  public_url?: string
  public_url_status?: "ready" | "platform_domain_required" | "platform_state_unavailable" | "platform_domain_generation_failed" | "route_sync_failed"
  domains?: DomainDTO[]
  container_error?: string
}

export type DeploymentDTO = {
  id: string
  service_id: string
  environment_id: string
  application_id?: string
  application_name?: string
  service_name?: string
  environment_name?: string
  environment_kind?: "production" | "staging"
  is_active?: boolean
  public_url?: string
  urls?: string[]
  branch?: string
  /** Empty when this deploy runs no command before it goes live. */
  pre_deploy_command?: string
  status: "QUEUED" | "BUILDING" | "SUCCESS" | "FAILED" | "CANCELLED"
  commit_hash: string
  /** The first line of the message. Empty until the server has the code. */
  commit_message?: string
  logs_path?: string
  image_ref?: string
  error_message?: string
  builder_kind?: string
  stack_kind?: string
  stack_label?: string
  trigger: string
  actor?: string
  cancelled_at?: string
  rollback_of?: string
  created_at: string
  updated_at: string
}

export type DeploymentFilter = {
  applicationID?: string
  serviceID?: string
  environmentID?: string
  status?: string
  trigger?: string
  branch?: string
  dateFrom?: string
  dateTo?: string
  cursor?: string
  limit?: number
}

export type DeploymentStepDTO = {
  id: number
  deployment_id: string
  service_id: string
  environment_id: string
  service_name?: string
  environment_name?: string
  request_id: string
  step: string
  status: string
  duration_ms: number
  error_code: string
  started_at: string
  ended_at: string
}

export type ServiceMetricDTO = {
  id: number
  service_id: string
  environment_id: string
  cpu_percent: number
  memory_bytes: number
  network_rx_bytes: number
  network_tx_bytes: number
  sampled_at: string
}

export type HTTPRequestDTO = {
  id: number
  request_id: string
  application_id?: string
  service_id?: string
  environment_id?: string
  method: string
  path: string
  status: number
  duration_ms: number
  started_at: string
}

export type ObservabilitySummaryDTO = {
  window_hours: number
  http_request_count: number
  /** Every answer from 400 up. */
  http_error_count: number
  /** The part of the errors from 500 up, which is the fault of HostForge. */
  http_server_error_count: number
  http_duration_p50_ms: number
  http_duration_p95_ms: number
  /** The oldest request that is still kept. */
  http_oldest_at?: string
}

/** The average use of the server in one minute. Of a long time, the busiest minutes. */
export type HostMinuteDTO = {
  at: string
  cpu_pct: number
  memory_pct: number
  disk_pct: number
  rx_bps: number
  tx_bps: number
}

/** One minute of requests to HostForge. Without requests, there is no time. */
export type RequestMinuteDTO = { at: string; requests: number; p95_ms: number | null }

export type DeployStepStatsDTO = { step: string; failed: number; typical_ms: number; longest_ms: number }

/** Times are of deploys and steps that worked. */
export type DeployStatsDTO = {
  ended: number
  failed: number
  typical_ms: number
  longest_ms: number
  steps: DeployStepStatsDTO[]
  times: Array<{ at: string; duration_ms: number }>
}

export type HostSampleDTO = {
  at: string
  cpu_pct: number
  per_core_pct?: number[]
  mem: { used_bytes: number; total_bytes: number; available_bytes?: number; used_pct: number }
  net: Array<{ iface: string; rx_bps: number; tx_bps: number }>
  disks: Array<{ mount: string; used_bytes: number; total_bytes: number; avail_bytes?: number; used_pct: number }>
  uptime_seconds: number
  rates_ready: boolean
  err?: string
}

export type PlatformEventDTO = {
  id: number
  application_id?: string
  service_id?: string
  environment_id?: string
  deployment_id?: string
  event_type: string
  status?: string
  actor?: string
  message: string
  detail?: string
  created_at: string
  application_name?: string
  environment_name?: string
  service_name?: string
  /** Empty when the service does not exist any more. */
  service_type?: ServiceDTO["service_type"]
  application_deleted?: boolean
  /** Why database work failed. */
  error_code?: string
}

export type EventFilter = {
  /** "activity" leaves out deploys, and database work that only waits. */
  feed?: "activity"
  applicationID?: string
  serviceID?: string
  type?: string
  group?: string
  result?: "ok" | "failed"
  dateFrom?: string
  dateTo?: string
  cursor?: string
  limit?: number
}

export type GitHubInstallationDTO = {
  installation_id: number
  account_login: string
  account_type: "User" | "Organization" | ""
  /** Which repositories HostForge may read. */
  repo_selection: "all" | "selected" | ""
  suspended: boolean
}

export type GitHubRepositoryDTO = {
  id: number
  full_name: string
  private: boolean
  default_branch: string
  clone_url: string
}

export type DomainDTO = {
  id: string
  application_id: string
  environment_id: string
  service_id: string
  domain_name: string
  // The address to open now: http:// while an sslip.io name has no certificate.
  url: string
  kind?: "custom" | "platform"
  ssl_status: "PENDING" | "ACTIVE" | "ERROR"
  last_cert_message?: string
  cert_checked_at?: string
  // Whether Caddy is currently routing this domain, independent of
  // ssl_status (ADR-0002 §6, §19). "invalid" is quarantined out of the
  // fleet render until the row changes.
  publish_state?: "published" | "unpublished" | "invalid"
  publish_error?: string
  created_at: string
  updated_at: string
}

/** One domain, for a list of all of them. */
export type ListedDomainDTO = DomainDTO & { service_name: string; application_name: string; environment_name: string }

export type DNSCheckDTO = { hostname: string; status: "ok" | "pending" | "unknown" | "lookup_error"; expected_ipv4?: string; resolved_ipv4: string[] }

export type DNSGuidanceDTO = {
  ipv4?: string
  ipv6?: string
  ipv4_source: "override" | "detected" | "unknown"
  ipv6_source: "override" | "detected" | "unknown" | "omitted"
  records: Array<{ type: "A" | "AAAA"; name: string; value: string; zone_hint?: string; note?: string }>
  checks?: DNSCheckDTO[]
  steps?: string[]
  message?: string
}

/** The two DNS records of the platform domain: the dashboard, and `*.` for the apps. */
export type PlatformDNSDTO = { domain: string; ipv4: string; dashboard: DNSCheckDTO; apps: DNSCheckDTO }

export type DomainMutationDTO = {
  status: string
  domain?: DomainDTO
  domain_id?: string
}

export type DeleteOutcomeDTO = {
  status: "deleted"
  routing_warning?: string
}

export type EnvironmentVariableDTO = {
  id: string
  application_id: string
  environment_id: string
  service_id?: string
  key: string
  value_last4: string
  created_at: string
  updated_at: string
}

export type OnboardingDTO = {
  bootstrap_enabled: boolean
  bootstrap_public_ip: string
  bootstrap_https_port: number
  bootstrap_expires_at: string
  github_app_complete: boolean
  platform_domain: string
  permanent_ingress_complete: boolean
  bootstrap_complete: boolean
  completed_at: string
  /** The name of the dashboard. Empty while it has only an IP address, or runs on your computer. */
  address: string
  /** False when the setup still asks for an address. */
  address_set: boolean
  /** The free name that this server can have, if any. */
  free_address: string
  finished: boolean
}

/** `local` is a HostForge that the internet cannot reach, such as one on your computer. */
export type GitHubWebhookDTO = { state: "reached" | "failed" | "unknown" | "local"; reason: string; received_at: string }

export type SystemStatusDTO = {
  version: string
  checks: Array<{ id: string; label: string; status: string; detail?: string; error_code?: string }>
  /** The newest release, only when it is newer than this server. */
  update?: { version: string; url: string } | null
}

/** What you can change in Settings. A limit of 0 is no limit. */
export type ServerSettingsDTO = {
  app_memory_bytes: number
  app_cpu_millis: number
  deploy_concurrency: number
  session_ttl_minutes: number
  /** The time between two cleanups. 0 is never. */
  cleanup_hours: number
  images_kept: number
  /** 0 is always. */
  build_log_days: number
  build_cache_bytes: number
  app_log_bytes: number
}

export type CleanupPart = "containers" | "images" | "build_logs" | "folders" | "build_cache"

export type CleanupDTO = {
  running: boolean
  last: { finished_at: string; freed_bytes: number; images: number; containers: number; build_logs: number; folders: number; failed: CleanupPart[] } | null
}

export type NotificationKind = "deploy_failed" | "app_crashed" | "backup_failed" | "job_failed" | "disk_low" | "deploy_worked"

export type NotificationServiceKind = "slack" | "discord" | "telegram" | "email"

/** Each service uses its own part. The server never sends the webhook, the token or the password. */
export type NotificationSettingsDTO = {
  webhook?: string
  bot_token?: string
  chat_id?: string
  host?: string
  port?: number
  username?: string
  password?: string
  from?: string
  to?: string
}

export type NotificationChannelDTO = {
  id: string
  kind: NotificationServiceKind
  name: string
  settings: NotificationSettingsDTO
  messages: NotificationKind[]
  last_sent_at: string
  /** Why the last message did not arrive. Empty after one that did. */
  last_error: string
}

export type SettingsDTO = {
  server: ServerSettingsDTO
  auth: { scheme: string; expires_at?: string; subject?: string }
  build: { version: string; version_display: string; commit: string; build_time: string; go_version: string; os: string; arch: string; started_at: string; uptime_seconds: number }
  paths: { data_dir: string; logs_dir: string; db_path: string; db_size_bytes: number; logs_dir_size_bytes: number }
  network: { listen: string; host_port: number; port_start: number; port_end: number; container_port: number }
  caddy: { root_config: string; generated_path: string; control_plane_path: string; sync_caddy: boolean; domain_sync_after_mutate: boolean; admin_url: string }
  webhooks: { base_path: string; async: boolean; rate_limit_per_minute: number; secret_set: boolean }
  dns: { server_ipv4: string; detected_ipv4: string; detected_ipv4_source: string; detected_ipv4_warning: string; server_ipv4_env: string }
  session: { ttl_minutes: number; cookie_secure: boolean; session_secret_set: boolean; api_token_set: boolean }
  health: { path: string; timeout_ms: number; retries: number; interval_ms: number; expected_min: number; expected_max: number }
  platform: { domain: string; configured: boolean; managed_domain_count: number }
}

export type RequestFilter = {
  method?: string
  path?: string
  statusClass?: "success" | "client_error" | "server_error"
  dateFrom?: string
  cursor?: string
  limit?: number
}

export type SessionDTO = { id: string; method: "github" | "password" | "link" | "secret"; ip: string; user_agent: string; created_at: string; last_seen_at: string; current: boolean }

export type AccessDTO = { name: string; account: { login: string; name: string; linked_at: string } | null; password_set_at: string | null; sessions: SessionDTO[] }

/** What the sign-in page can offer. It is public, so it names nobody. */
export type SignInMethodsDTO = { password: boolean; github: boolean; secret: boolean; github_knows_address: boolean; setup_finished: boolean }

export const api = {
  session: (signal?: AbortSignal) => apiRequest<{ authenticated: boolean }>("/auth/session", { signal }),
  login: (token: string) =>
    apiRequest<{ authenticated: boolean }>("/auth/session", {
      method: "POST",
      headers: { Authorization: `Bearer ${token.trim()}` },
    }),
  signInWithPassword: (password: string) => apiRequest<{ authenticated: boolean }>("/auth/session", { method: "POST", body: JSON.stringify({ password }) }),
  logout: () => apiRequest<{ authenticated: boolean }>("/auth/session", { method: "DELETE" }),
  signInMethods: (address: string, signal?: AbortSignal) => apiRequest<SignInMethodsDTO>("/auth/methods?address=" + encodeURIComponent(address), { signal }),
  useSignInLink: (code: string) => apiRequest<{ authenticated: boolean }>("/auth/session", { method: "POST", body: JSON.stringify({ code }) }),
  startGitHubSignIn: (input: { link: boolean; choose_account: boolean }) => apiRequest<{ url: string }>("/auth/github", { method: "POST", body: JSON.stringify(input) }),
  finishGitHubSignIn: (code: string, state: string) => apiRequest<{ status: "ok" }>("/auth/github/callback", { method: "POST", body: JSON.stringify({ code, state }) }),
  access: (signal?: AbortSignal) => apiRequest<AccessDTO>("/api/access", { signal }),
  setOwnerName: (name: string) => apiRequest<{ status: "ok" }>("/api/access/name", { method: "PUT", body: JSON.stringify({ name }) }),
  setOwnerPassword: (password: string) => apiRequest<{ status: "ok" }>("/api/access/password", { method: "PUT", body: JSON.stringify({ password }) }),
  createSignInCode: () => apiRequest<{ code: string }>("/api/access/link", { method: "POST" }),
  endSession: (id: string) => apiRequest<{ status: "ok" }>("/api/access/sessions/" + encodeURIComponent(id), { method: "DELETE" }),
  endOtherSessions: () => apiRequest<{ status: "ok" }>("/api/access/sessions", { method: "DELETE" }),
  onboarding: (signal?: AbortSignal) => apiRequest<{ onboarding: OnboardingDTO }>("/api/onboarding", { signal }),
  useFreeAddress: () => apiRequest<{ status: "ok"; address: string }>("/api/onboarding", { method: "PATCH", body: JSON.stringify({ free_address: true }) }),
  finishSetup: () => apiRequest<{ status: "ok" }>("/api/onboarding", { method: "PATCH", body: JSON.stringify({ finished: true }) }),
  systemStatus: (signal?: AbortSignal) => apiRequest<SystemStatusDTO>("/api/system/status", { signal }),
  updateServerSettings: (change: Partial<ServerSettingsDTO>) => apiRequest<ServerSettingsDTO>("/api/settings", { method: "PATCH", body: JSON.stringify(change) }),
  settings: (signal?: AbortSignal) => apiRequest<SettingsDTO>("/api/settings", { signal }),
  settingsAction: (action: "caddy-validate" | "caddy-sync" | "refresh-status" | "detect-public-ipv4") => apiRequest<Record<string, unknown>>("/api/settings/actions/" + action, { method: "POST" }),
  cleanup: (signal?: AbortSignal) => apiRequest<CleanupDTO>("/api/settings/cleanup", { signal }),
  startCleanup: () => apiRequest<CleanupDTO>("/api/settings/cleanup", { method: "POST" }),
  notificationChannels: (signal?: AbortSignal) => apiRequest<{ channels: NotificationChannelDTO[] }>("/api/settings/notifications", { signal }),
  addNotificationChannel: (channel: { kind: NotificationServiceKind; name: string; messages: NotificationKind[]; settings: NotificationSettingsDTO }) => apiRequest<{ channel: NotificationChannelDTO }>("/api/settings/notifications", { method: "POST", body: JSON.stringify(channel) }),
  updateNotificationChannel: (id: string, change: { name: string; messages: NotificationKind[]; settings?: NotificationSettingsDTO }) => apiRequest<{ status: string }>(`/api/settings/notifications/${id}`, { method: "PATCH", body: JSON.stringify(change) }),
  deleteNotificationChannel: (id: string) => apiRequest<{ status: string }>(`/api/settings/notifications/${id}`, { method: "DELETE" }),
  testNotificationChannel: (id: string) => apiRequest<{ status: string }>(`/api/settings/notifications/${id}/test`, { method: "POST" }),
  platformDNS: (domain: string, signal?: AbortSignal) => apiRequest<PlatformDNSDTO>("/api/settings/platform-dns?domain=" + encodeURIComponent(domain), { signal }),
  updatePlatformDomain: (domain: string) => apiRequest<{ status: string; platform_domain: string }>("/api/settings/platform-domain", { method: "PATCH", body: JSON.stringify({ domain }) }),

  applications: async (signal?: AbortSignal) => {
    const payload = await apiRequest<{ applications: ApplicationDTO[] | null }>("/api/applications", { signal })
    return { ...payload, applications: Array.isArray(payload.applications) ? payload.applications : [] }
  },
  application: async (id: string, signal?: AbortSignal) => {
    const payload = await apiRequest<{ application: ApplicationDTO; environments: EnvironmentDTO[] | null; services: ServiceDTO[] | null; service_bindings: Record<string, ServiceEnvironmentDTO[]> | null; database_instances?: Record<string, DatabaseInstanceDTO[]> | null }>(
      `/api/applications/${encodeURIComponent(id)}`,
      { signal },
    )
    return {
      ...payload,
      environments: Array.isArray(payload.environments) ? payload.environments : [],
      services: Array.isArray(payload.services) ? payload.services : [],
      service_bindings: payload.service_bindings && typeof payload.service_bindings === "object" ? payload.service_bindings : {},
      ...(payload.database_instances && typeof payload.database_instances === "object" ? { database_instances: payload.database_instances } : {}),
    }
  },
  createApplication: (input: { name: string; description: string }) =>
    apiRequest<{ application: ApplicationDTO }>("/api/applications", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateEnvironment: (applicationID: string, environmentID: string, input: { name: string }) =>
    apiRequest<{ status: "ok"; environment: EnvironmentDTO }>(`/api/applications/${encodeURIComponent(applicationID)}/environments/${encodeURIComponent(environmentID)}`, { method: "PATCH", body: JSON.stringify(input) }),
  updateApplication: (id: string, input: Partial<Pick<ApplicationDTO, "name" | "description" | "archived">>) =>
    apiRequest<{ application: ApplicationDTO }>(`/api/applications/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  deleteApplication: (id: string) =>
    apiRequest<DeleteOutcomeDTO>(`/api/applications/${encodeURIComponent(id)}`, { method: "DELETE" }),
  databaseEngines: (signal?: AbortSignal) =>
    apiRequest<{
      engines: DatabaseEngineDTO[]
      resource_presets: DatabaseResourcePresetDTO[]
      resource_capacity?: {
        available: boolean
        cpu_total_millis: number
        cpu_allocated_millis: number
        cpu_reserve_millis: number
        cpu_available_millis: number
        memory_total_bytes: number
        memory_allocated_bytes: number
        memory_reserve_bytes: number
        memory_available_bytes: number
      }
    }>("/api/database-engines", { signal }),
  createDatabaseService: (
    applicationID: string,
    input: {
      name: string
      engine: DatabaseEngineDTO["id"]
      version: string
      environment_ids: string[]
      resource_preset: DatabaseResourcePresetDTO["id"]
      custom_cpu_millis?: number
      custom_memory_bytes?: number
      backup_enabled?: boolean
      backup_destination_id?: string
    },
  ) => apiRequest<{
    status: "queued"
    service: ServiceDTO
    database: { service_id: string; engine: DatabaseEngineDTO["id"]; default_version: string }
    instances: DatabaseInstanceDTO[]
    bindings: Array<{ id: string; database_instance_id: string; environment_id: string; consumer_service_id: string; variable_key: string; replace_existing: boolean }>
    operations: DatabaseOperationDTO[]
  }>(`/api/applications/${encodeURIComponent(applicationID)}/database-services`, { method: "POST", body: JSON.stringify(input) }),
  databasePrivateURL: (instanceID: string) =>
    apiRequest<{ url: string }>(`/api/database-instances/${encodeURIComponent(instanceID)}/credentials`, { method: "POST", cache: "no-store" }),
  databaseGateway: (engine: string, signal?: AbortSignal) =>
    apiRequest<{ engine: string; adapter_available: boolean; gateway?: DatabaseGatewayEndpointDTO; reserved_hostname?: string; unavailable_reason?: string; expected_ipv4?: string; expected_ipv6?: string }>(`/api/database-gateways/${encodeURIComponent(engine)}`, { signal }),
  databaseExternalAccess: (instanceID: string, signal?: AbortSignal) =>
    apiRequest<DatabaseExternalAccessDTO>(`/api/database-instances/${encodeURIComponent(instanceID)}/external-access`, { signal }),
  createDatabaseExternalConnection: (instanceID: string, input: { name: string; profile: DatabaseExternalConnectionDTO["permission_profile"]; cidrs: string[]; port?: number; expires_at?: string; confirm_open_access: boolean }) =>
    apiRequest<{ status: "queued"; connection: DatabaseExternalConnectionDTO; operation: DatabaseGatewayOperationDTO }>(`/api/database-instances/${encodeURIComponent(instanceID)}/external-connections`, { method: "POST", body: JSON.stringify(input) }),
  updateDatabaseExternalConnection: (connectionID: string, input: { name: string; profile: DatabaseExternalConnectionDTO["permission_profile"]; cidrs: string[]; expires_at?: string; confirm_open_access: boolean }) =>
    apiRequest<{ status: "queued"; connection: DatabaseExternalConnectionDTO; operation: DatabaseGatewayOperationDTO }>(`/api/database-external-connections/${encodeURIComponent(connectionID)}`, { method: "PATCH", body: JSON.stringify(input) }),
  databaseExternalConnectionAction: (connectionID: string, action: "disable" | "enable" | "rotate" | "revoke", input: { grace_period_hours?: number; confirmation?: string } = {}) =>
    apiRequest<{ status: "queued"; operation: DatabaseGatewayOperationDTO }>(`/api/database-external-connections/${encodeURIComponent(connectionID)}/${action}`, { method: "POST", body: JSON.stringify(input) }),
  revealDatabaseExternalCredentials: (connectionID: string) =>
    apiRequest<DatabaseExternalCredentialRevealDTO>(`/api/database-external-connections/${encodeURIComponent(connectionID)}/credentials`, { method: "POST", cache: "no-store" }),

  service: async (id: string, signal?: AbortSignal) => {
    const payload = await apiRequest<{
      service: ServiceDTO
      bindings: ServiceEnvironmentDTO[] | null
      environment_states: ServiceEnvironmentStateDTO[] | null
      /** A storage folder, or backups from when it had one. Not the volumes of a Compose file. */
      has_files_to_back_up?: boolean
      database?: { service_id: string; engine: DatabaseEngineDTO["id"]; default_version: string }
      database_instances?: DatabaseInstanceDTO[] | null
      database_bindings?: Record<string, Array<{ id: string; database_instance_id: string; environment_id: string; consumer_service_id: string; variable_key: string; replace_existing: boolean }>> | null
      database_credentials?: Record<string, DatabaseCredentialMetadataDTO> | null
      database_operations?: DatabaseOperationDTO[] | null
    }>(
      `/api/services/${encodeURIComponent(id)}`,
      { signal },
    )
    return {
      ...payload,
      bindings: payload.bindings ?? [],
      environment_states: payload.environment_states ?? [],
    }
  },
  createService: (
    applicationID: string,
    input: Omit<ServiceDTO, "id" | "application_id" | "service_type" | "created_at" | "updated_at"> & {
      environment_id?: string
      branch?: string
      auto_deploy?: boolean
    },
  ) =>
    apiRequest<{ service: ServiceDTO; binding?: ServiceEnvironmentDTO }>(`/api/applications/${encodeURIComponent(applicationID)}/services`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateService: (id: string, input: Partial<Omit<ServiceDTO, "id" | "application_id" | "service_type" | "created_at" | "updated_at">>) =>
    apiRequest<{ service: ServiceDTO }>("/api/services/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify(input) }),
  deleteService: (id: string) => apiRequest<DeleteOutcomeDTO>("/api/services/" + encodeURIComponent(id), { method: "DELETE" }),
  storage: (signal?: AbortSignal) => apiRequest<{ folders: StorageFolderDTO[] }>("/api/storage", { signal }),
  serviceStorage: (id: string, signal?: AbortSignal) => apiRequest<{ folders: StorageFolderDTO[] }>(`/api/services/${encodeURIComponent(id)}/storage`, { signal }),
  addServiceStorage: (id: string, path: string) => apiRequest<{ folder: Pick<StorageFolderDTO, "id" | "path"> }>(`/api/services/${encodeURIComponent(id)}/storage`, { method: "POST", body: JSON.stringify({ path }) }),
  deleteServiceStorage: (id: string, folderID: string) => apiRequest<{ status: "deleted" }>(`/api/services/${encodeURIComponent(id)}/storage/${encodeURIComponent(folderID)}`, { method: "DELETE" }),
  /** Removes a database and its data. With `last_backup` it makes a backup first, and stops when that fails. */
  deleteDatabase: (id: string, input: { confirmation: string; last_backup: boolean }) =>
    apiRequest<{ status: "queued"; operation: DatabaseOperationDTO }>("/api/services/" + encodeURIComponent(id), { method: "DELETE", body: JSON.stringify(input) }),
  databaseUsers: (id: string, signal?: AbortSignal) => apiRequest<{ apps: DatabaseUserDTO[] }>(`/api/database-services/${encodeURIComponent(id)}/apps`, { signal }),
  restoreDeletedDatabase: (id: string) =>
    apiRequest<{ status: "queued"; operations: DatabaseOperationDTO[] }>(
      `/api/database-services/${encodeURIComponent(id)}/restore-deleted`,
      { method: "POST" },
    ),
  databaseRuntimeAction: (instanceID: string, action: "start" | "stop" | "restart") =>
    apiRequest<{ status: "queued"; operation: DatabaseOperationDTO }>(
      `/api/database-instances/${encodeURIComponent(instanceID)}/${action}`,
      { method: "POST" },
    ),
  rotateDatabaseCredentials: (instanceID: string) =>
    apiRequest<{ status: "queued"; operation: DatabaseOperationDTO }>(
      `/api/database-instances/${encodeURIComponent(instanceID)}/rotate-credentials`,
      { method: "POST" },
    ),
  databaseUpgradePreflight: (instanceID: string, signal?: AbortSignal) =>
    apiRequest<DatabaseUpgradePreflightDTO>(`/api/database-instances/${encodeURIComponent(instanceID)}/upgrade`, { signal }),
  upgradeDatabaseInstance: (instanceID: string) =>
    apiRequest<{ status: "queued"; operation: DatabaseOperationDTO }>(`/api/database-instances/${encodeURIComponent(instanceID)}/upgrade`, { method: "POST" }),
  databaseLogs: (instanceID: string, tail = 200, signal?: AbortSignal) =>
    apiRequest<{ instance_id: string; logs: string }>(
      `/api/database-instances/${encodeURIComponent(instanceID)}/logs?tail=${tail}`,
      { signal },
    ),
  databaseMetrics: (instanceID: string, signal?: AbortSignal) =>
    apiRequest<{ instance_id: string; metric: DatabaseMetricDTO }>(
      `/api/database-instances/${encodeURIComponent(instanceID)}/metrics`,
      { signal },
    ),
  backupDestinations: (signal?: AbortSignal) =>
    apiRequest<{ destinations: BackupDestinationDTO[] }>("/api/backup-destinations", { signal }),
  createBackupDestination: (input: {
    name: string; provider: "r2" | "s3"; account_id?: string; endpoint?: string; region?: string;
    bucket: string; object_prefix?: string; path_style?: boolean; server_side_encryption?: "" | "AES256" | "aws:kms"; sse_kms_key_id?: string; access_key_id: string; secret_access_key: string
  }) => apiRequest<{ destination: BackupDestinationDTO }>("/api/backup-destinations", { method: "POST", body: JSON.stringify(input) }),
  updateBackupDestination: (id: string, input: Partial<{
    name: string; provider: "r2" | "s3"; account_id: string; endpoint: string; region: string;
    bucket: string; object_prefix: string; path_style: boolean; server_side_encryption: "" | "AES256" | "aws:kms"; sse_kms_key_id: string; access_key_id: string; secret_access_key: string
  }>) => apiRequest<{ destination: BackupDestinationDTO }>(`/api/backup-destinations/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) }),
  testBackupDestination: (id: string) => apiRequest<{ destination: BackupDestinationDTO }>(`/api/backup-destinations/${encodeURIComponent(id)}/test`, { method: "POST" }),
  deleteBackupDestination: (id: string) => apiRequest<{ status: "deleted" }>(`/api/backup-destinations/${encodeURIComponent(id)}`, { method: "DELETE" }),
  databaseBackupPolicy: (instanceID: string, signal?: AbortSignal) => apiRequest<{ policy: DatabaseBackupPolicyDTO | null }>(`/api/database-instances/${encodeURIComponent(instanceID)}/backup-policy`, { signal }),
  saveDatabaseBackupPolicy: (instanceID: string, input: { destination_id: string; enabled: boolean; schedule: string; timezone: string; retention_days: number }) => apiRequest<{ policy: DatabaseBackupPolicyDTO }>(`/api/database-instances/${encodeURIComponent(instanceID)}/backup-policy`, { method: "PUT", body: JSON.stringify(input) }),
  databaseBackups: (instanceID: string, signal?: AbortSignal) => apiRequest<{ backups: DatabaseBackupDTO[] }>(`/api/database-instances/${encodeURIComponent(instanceID)}/backups`, { signal }),
  fileBackups: (signal?: AbortSignal) => apiRequest<{ apps: AppWithFilesDTO[]; deleted: FileBackupDTO[] }>("/api/file-backups", { signal }),
  appFileBackups: (serviceID: string, environmentID: string, signal?: AbortSignal) =>
    apiRequest<{ schedule: FileBackupScheduleDTO | null; folders: FileFolderDTO[]; backups: FileBackupDTO[]; last_restore: FileRestoreDTO | null }>(appFileBackupsPath(serviceID, environmentID), { signal }),
  createFileBackup: (serviceID: string, environmentID: string) => apiRequest<{ status: "queued" }>(appFileBackupsPath(serviceID, environmentID), { method: "POST" }),
  saveFileBackupSchedule: (serviceID: string, environmentID: string, input: Omit<FileBackupScheduleDTO, "next_scheduled_at">) =>
    apiRequest<{ status: "saved" }>(appFileBackupsPath(serviceID, environmentID), { method: "PUT", body: JSON.stringify(input) }),
  restoreFileBackup: (id: string, confirmation: string) => apiRequest<{ status: "queued" }>(`/api/file-backups/${encodeURIComponent(id)}/restore`, { method: "POST", body: JSON.stringify({ confirmation }) }),
  deleteFileBackup: (id: string) => apiRequest<{ status: "deleted" }>(`/api/file-backups/${encodeURIComponent(id)}`, { method: "DELETE" }),
  scheduledJobs: (signal?: AbortSignal) => apiRequest<{ jobs: ScheduledJobDTO[] }>("/api/scheduled-jobs", { signal }),
  appScheduledJobs: (serviceID: string, environmentID: string, signal?: AbortSignal) => apiRequest<{ jobs: ScheduledJobDTO[] }>(appScheduledJobsPath(serviceID, environmentID), { signal }),
  createScheduledJob: (serviceID: string, environmentID: string, input: ScheduledJobInput) => apiRequest<{ job: ScheduledJobDTO }>(appScheduledJobsPath(serviceID, environmentID), { method: "POST", body: JSON.stringify(input) }),
  updateScheduledJob: (id: string, input: ScheduledJobInput) => apiRequest<{ job: ScheduledJobDTO }>(`/api/scheduled-jobs/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(input) }),
  deleteScheduledJob: (id: string) => apiRequest<{ status: "deleted" }>(`/api/scheduled-jobs/${encodeURIComponent(id)}`, { method: "DELETE" }),
  scheduledJobRuns: (id: string, signal?: AbortSignal) => apiRequest<{ runs: ScheduledJobRunDTO[] }>(`/api/scheduled-jobs/${encodeURIComponent(id)}/runs`, { signal }),
  runScheduledJob: (id: string) => apiRequest<{ run: ScheduledJobRunDTO }>(`/api/scheduled-jobs/${encodeURIComponent(id)}/runs`, { method: "POST" }),
  scheduledJobLog: (runID: string, signal?: AbortSignal) => apiRequest<{ run: ScheduledJobRunDTO; log: string }>(`/api/scheduled-job-runs/${encodeURIComponent(runID)}/log`, { signal }),
  stopScheduledJobRun: (runID: string) => apiRequest<{ status: "stopping" }>(`/api/scheduled-job-runs/${encodeURIComponent(runID)}/stop`, { method: "POST" }),
  databases: (signal?: AbortSignal) => apiRequest<{ databases: ListedDatabaseDTO[] }>("/api/databases", { signal }),
  deletedDatabaseBackups: (signal?: AbortSignal) => apiRequest<{ backups: DeletedDatabaseBackupDTO[] }>("/api/database-backups/deleted", { signal }),
  createDatabaseBackup: (instanceID: string) => apiRequest<{ backup: DatabaseBackupDTO; operation: DatabaseOperationDTO }>(`/api/database-instances/${encodeURIComponent(instanceID)}/backups`, { method: "POST" }),
  restoreDatabaseBackup: (backupID: string, input: { mode?: "new_service" | "replace_current"; target_instance_id?: string; confirmation?: string; application_id?: string; environment_id?: string; name?: string }) =>
    apiRequest<{ status: "queued"; operation: DatabaseOperationDTO; target_instance?: DatabaseInstanceDTO }>(`/api/database-backups/${encodeURIComponent(backupID)}/restore`, { method: "POST", body: JSON.stringify(input) }),
  deleteDatabaseBackup: (backupID: string) => apiRequest<{ status: "deleted" }>(`/api/database-backups/${encodeURIComponent(backupID)}`, { method: "DELETE" }),
  deleteDatabaseBinding: (bindingID: string) => apiRequest<{ status: "deleted" }>(`/api/database-bindings/${encodeURIComponent(bindingID)}`, { method: "DELETE" }),
  updateServiceBinding: (
    serviceID: string,
    environmentID: string,
    input: { branch: string; auto_deploy: boolean },
  ) =>
    apiRequest<{ binding: ServiceEnvironmentDTO }>(
      `/api/services/${encodeURIComponent(serviceID)}/environments/${encodeURIComponent(environmentID)}`,
      { method: "PATCH", body: JSON.stringify(input) },
    ),
  serviceMetrics: async (serviceID: string, environmentID: string, points = 120, signal?: AbortSignal) => {
    const payload = await apiRequest<{ supported: boolean; stale?: boolean; stale_reason?: "service_stopped" | "collector_delayed"; error_code?: string; deployment_id?: string; sample?: ServiceMetricDTO; samples: ServiceMetricDTO[] | null; sample_interval_seconds?: number }>("/api/services/" + encodeURIComponent(serviceID) + "/environments/" + encodeURIComponent(environmentID) + "/metrics?points=" + points, { signal })
    return { ...payload, samples: payload.samples ?? [] }
  },
  observabilitySummary: (hours: number, signal?: AbortSignal) => apiRequest<{ summary: ObservabilitySummaryDTO }>("/api/observability/summary?hours=" + hours, { signal }),
  serverHistory: (hours: number, signal?: AbortSignal) => apiRequest<{ supported: boolean; samples: HostMinuteDTO[] }>("/api/observability/server?hours=" + hours, { signal }),
  requestHistory: (hours: number, signal?: AbortSignal) => apiRequest<{ minutes: RequestMinuteDTO[] }>("/api/observability/request-history?hours=" + hours, { signal }),
  deployStats: ({ hours, applicationID, serviceID }: { hours: number; applicationID?: string; serviceID?: string }, signal?: AbortSignal) => {
    const params = new URLSearchParams({ hours: String(hours) })
    if (applicationID) params.set("application_id", applicationID)
    if (serviceID) params.set("service_id", serviceID)
    return apiRequest<{ deploys: DeployStatsDTO }>("/api/observability/deploys?" + params, { signal })
  },
  observabilityRequests: async (filters: RequestFilter = {}, signal?: AbortSignal) => {
    const params = new URLSearchParams()
    if (filters.method) params.set("method", filters.method)
    if (filters.path) params.set("path", filters.path)
    if (filters.statusClass) params.set("status_class", filters.statusClass)
    if (filters.dateFrom) params.set("date_from", filters.dateFrom)
    if (filters.cursor) params.set("cursor", filters.cursor)
    if (filters.limit) params.set("limit", String(filters.limit))
    const payload = await apiRequest<{ requests: HTTPRequestDTO[] | null; next_cursor: string }>("/api/observability/requests" + (params.size ? "?" + params : ""), { signal })
    return { ...payload, requests: payload.requests ?? [] }
  },
  hostSnapshot: (signal?: AbortSignal) => apiRequest<{ supported: boolean; error_code?: string; sample?: HostSampleDTO }>("/api/system/host/snapshot", { signal }),
  hostHistory: async (points = 120, signal?: AbortSignal) => {
    const payload = await apiRequest<{ supported: boolean; error_code?: string; samples: HostSampleDTO[] | null }>("/api/system/host/history?points=" + points, { signal })
    return { ...payload, samples: payload.samples ?? [] }
  },
  events: (filters: EventFilter = {}, signal?: AbortSignal) => {
    const params = new URLSearchParams()
    if (filters.feed) params.set("feed", filters.feed)
    if (filters.group) params.set("group", filters.group)
    if (filters.result) params.set("result", filters.result)
    if (filters.applicationID) params.set("application_id", filters.applicationID)
    if (filters.serviceID) params.set("service_id", filters.serviceID)
    if (filters.type) params.set("type", filters.type)
    if (filters.dateFrom) params.set("date_from", filters.dateFrom)
    if (filters.dateTo) params.set("date_to", filters.dateTo)
    if (filters.cursor) params.set("cursor", filters.cursor)
    if (filters.limit) params.set("limit", String(filters.limit))
    const query = params.size ? "?" + params.toString() : ""
    return apiRequest<{ events: PlatformEventDTO[] | null; next_cursor: string }>("/api/events" + query, { signal }).then((payload) => ({ ...payload, events: payload.events ?? [] }))
  },
  githubApp: (signal?: AbortSignal) => apiRequest<{ app: { configured: boolean; app_id?: number; slug?: string; html_url?: string; updated_at?: string } }>("/api/github/app", { signal }),
  deleteGitHubApp: () => apiRequest<{ status: "deleted" }>("/api/github/app", { method: "DELETE" }),
  githubManifest: (input: { name: string; url: string; callback_url: string; webhook_url?: string }) => apiRequest<{ manifest: Record<string, unknown>; post_url: string; callback_url: string; webhook_url: string }>("/api/github/app/manifest", { method: "POST", body: JSON.stringify(input) }),
  githubManifestExchange: (code: string, state: string) => apiRequest<{ app: { configured: boolean; app_id: number; slug: string }; install_url: string }>("/api/github/app/manifest/exchange", { method: "POST", body: JSON.stringify({ code, state }) }),
  githubWebhook: (signal?: AbortSignal) => apiRequest<GitHubWebhookDTO>("/api/github/webhook", { signal }),
  githubInstallations: (signal?: AbortSignal) => apiRequest<{ installations: GitHubInstallationDTO[] | null }>("/api/github/installations", { signal }).then((payload) => ({ ...payload, installations: payload.installations ?? [] })),
  syncGitHubInstallations: () => apiRequest<{ installations: GitHubInstallationDTO[] | null }>("/api/github/installations/sync", { method: "POST" }).then((payload) => ({ ...payload, installations: payload.installations ?? [] })),
  githubRepositories: (installationID: number, signal?: AbortSignal) => apiRequest<{ repositories: GitHubRepositoryDTO[] | null }>("/api/github/installations/" + installationID + "/repositories", { signal }).then((payload) => ({ ...payload, repositories: payload.repositories ?? [] })),
  repositoryBranches: (repoURL: string, installationID: number, signal?: AbortSignal) => {
    const params = new URLSearchParams({ repo_url: repoURL, installation_id: String(installationID) })
    return apiRequest<{ branches: string[] | null; default_branch: string }>("/api/repositories/branches?" + params.toString(), { signal }).then((payload) => ({ ...payload, branches: payload.branches ?? [] }))
  },
  compose: ({ repoURL, installationID, branch, folder, file }: { repoURL: string; installationID: number; branch: string; folder: string; file: string }, signal?: AbortSignal) =>
    apiRequest<{ compose: ComposeDTO }>("/api/repositories/compose?" + new URLSearchParams({ repo_url: repoURL, installation_id: String(installationID), branch, root_directory: folder, compose_file: file }), { signal }),
  domains: (applicationID: string, environmentID: string, serviceID = "", signal?: AbortSignal, checkDNS = false) => {
    const params = new URLSearchParams()
    if (serviceID) params.set("service_id", serviceID)
    if (checkDNS) params.set("check_dns", "1")
    const query = params.size ? "?" + params.toString() : ""
    return apiRequest<{ domains: DomainDTO[] | null; dns_guidance: DNSGuidanceDTO }>("/api/applications/" + encodeURIComponent(applicationID) + "/environments/" + encodeURIComponent(environmentID) + "/domains" + query, { signal }).then((payload) => ({ ...payload, domains: payload.domains ?? [] }))
  },
  allDomains: (signal?: AbortSignal) => apiRequest<{ domains: ListedDomainDTO[] }>("/api/domains", { signal }),
  createDomain: (applicationID: string, environmentID: string, input: { domain_name: string; service_id: string }) =>
    apiRequest<DomainMutationDTO>("/api/applications/" + encodeURIComponent(applicationID) + "/environments/" + encodeURIComponent(environmentID) + "/domains", { method: "POST", body: JSON.stringify(input) }),
  updateDomain: (applicationID: string, environmentID: string, domainID: string, input: { domain_name: string; service_id: string }) =>
    apiRequest<DomainMutationDTO>("/api/applications/" + encodeURIComponent(applicationID) + "/environments/" + encodeURIComponent(environmentID) + "/domains/" + encodeURIComponent(domainID), { method: "PATCH", body: JSON.stringify(input) }),
  deleteDomain: (applicationID: string, environmentID: string, domainID: string) =>
    apiRequest<DomainMutationDTO>("/api/applications/" + encodeURIComponent(applicationID) + "/environments/" + encodeURIComponent(environmentID) + "/domains/" + encodeURIComponent(domainID), { method: "DELETE" }),
  environmentVariables: (applicationID: string, environmentID: string, serviceID = "", signal?: AbortSignal) => {
    const query = serviceID ? "?service_id=" + encodeURIComponent(serviceID) : ""
    return apiRequest<{ variables: EnvironmentVariableDTO[] | null }>("/api/applications/" + encodeURIComponent(applicationID) + "/environments/" + encodeURIComponent(environmentID) + "/variables" + query, { signal }).then((payload) => ({ ...payload, variables: payload.variables ?? [] }))
  },
  upsertEnvironmentVariable: (applicationID: string, environmentID: string, input: { key: string; value: string; service_id?: string }) =>
    apiRequest<{ variable: EnvironmentVariableDTO }>("/api/applications/" + encodeURIComponent(applicationID) + "/environments/" + encodeURIComponent(environmentID) + "/variables", { method: "POST", body: JSON.stringify(input) }),
  deleteEnvironmentVariable: (applicationID: string, environmentID: string, variableID: string) =>
    apiRequest<{ status: "deleted" }>("/api/applications/" + encodeURIComponent(applicationID) + "/environments/" + encodeURIComponent(environmentID) + "/variables/" + encodeURIComponent(variableID), { method: "DELETE" }),
  stopService: (serviceID: string, environmentID: string) =>
    apiRequest<{ status: "stopped"; deployment_id: string; container_id: string }>("/api/services/" + encodeURIComponent(serviceID) + "/environments/" + encodeURIComponent(environmentID) + "/stop", { method: "POST" }),
  restartService: (serviceID: string, environmentID: string) =>
    apiRequest<{ status: "running"; deployment_id: string; container_id: string }>("/api/services/" + encodeURIComponent(serviceID) + "/environments/" + encodeURIComponent(environmentID) + "/restart", { method: "POST" }),
  deployments: (filters: DeploymentFilter = {}, signal?: AbortSignal) => {
    const params = new URLSearchParams()
    if (filters.applicationID) params.set("application_id", filters.applicationID)
    if (filters.serviceID) params.set("service_id", filters.serviceID)
    if (filters.environmentID) params.set("environment_id", filters.environmentID)
    if (filters.status) params.set("status", filters.status)
    if (filters.trigger) params.set("trigger", filters.trigger)
    if (filters.branch) params.set("branch", filters.branch)
    if (filters.dateFrom) params.set("date_from", filters.dateFrom)
    if (filters.dateTo) params.set("date_to", filters.dateTo)
    if (filters.cursor) params.set("cursor", filters.cursor)
    if (filters.limit) params.set("limit", String(filters.limit))
    const query = params.size ? "?" + params.toString() : ""
    return apiRequest<{ deployments: DeploymentDTO[] | null; next_cursor: string }>("/api/deployments" + query, { signal }).then((payload) => ({ ...payload, deployments: payload.deployments ?? [] }))
  },
  deployment: (id: string, signal?: AbortSignal) => apiRequest<{ deployment: DeploymentDTO }>("/api/deployments/" + encodeURIComponent(id), { signal }),
  deploymentSteps: (id: string, signal?: AbortSignal) => apiRequest<{ deployment_id: string; steps: DeploymentStepDTO[] | null }>("/api/deployments/" + encodeURIComponent(id) + "/steps", { signal }).then((payload) => ({ ...payload, steps: payload.steps ?? [] })),
  deploymentLogs: (id: string, signal?: AbortSignal) => apiRequest<{ eof: number; text: string }>("/api/deployments/" + encodeURIComponent(id) + "/logs?eof_meta=1&tail_lines=1000", { signal }),
  deploy: (serviceID: string, environmentID: string) => apiRequest<{ deployment: DeploymentDTO }>("/api/services/" + encodeURIComponent(serviceID) + "/environments/" + encodeURIComponent(environmentID) + "/deployments", { method: "POST" }),
  redeploy: (id: string) => apiRequest<{ deployment: DeploymentDTO }>("/api/deployments/" + encodeURIComponent(id) + "/redeploy", { method: "POST" }),
  rollback: (id: string) => apiRequest<{ deployment: DeploymentDTO }>("/api/deployments/" + encodeURIComponent(id) + "/rollback", { method: "POST" }),
  cancelDeployment: (id: string) => apiRequest<{ status: "cancelled" }>("/api/deployments/" + encodeURIComponent(id) + "/cancel", { method: "POST" }),
}

function appFileBackupsPath(serviceID: string, environmentID: string) {
  return `/api/services/${encodeURIComponent(serviceID)}/file-backups/${encodeURIComponent(environmentID)}`
}

function appScheduledJobsPath(serviceID: string, environmentID: string) {
  return `/api/services/${encodeURIComponent(serviceID)}/scheduled-jobs/${encodeURIComponent(environmentID)}`
}

/** For a link, so the browser saves the file while it arrives. */
export function fileBackupDownloadURL(id: string) {
  return `/api/file-backups/${encodeURIComponent(id)}/download`
}

export const queryKeys = {
  session: ["session"] as const,
  signInMethods: ["sign-in-methods"] as const,
  access: ["access"] as const,
  onboarding: ["onboarding"] as const,
  systemStatus: ["system-status"] as const,
  settings: ["settings"] as const,
  notificationChannels: ["notification-channels"] as const,
  cleanup: ["cleanup"] as const,
  applications: ["applications"] as const,
  databases: ["databases"] as const,
  allDomains: ["all-domains"] as const,
  databaseEngines: ["database-engines"] as const,
  backupDestinations: ["backup-destinations"] as const,
  databaseGateway: (engine: string) => ["database-gateways", engine] as const,
  databaseExternalAccess: (instanceID: string) => ["database-external-access", instanceID] as const,
  application: (id: string) => ["applications", id] as const,
  serviceMetrics: (serviceID: string, environmentID: string, points = 120) => ["service-metrics", serviceID, environmentID, points] as const,
  observability: (part: "server" | "deploys" | "summary" | "request-history" | "requests", ...filters: unknown[]) => ["observability", part, ...filters] as const,
  hostSnapshot: ["host-snapshot"] as const,
  hostHistory: (points = 120) => ["host-history", points] as const,
  eventList: (filter: EventFilter) => ["events", filter] as const,
  platformDNS: (domain: string) => ["platform-dns", domain] as const,
  githubApp: ["github-app"] as const,
  githubWebhook: ["github-webhook"] as const,
  githubInstallations: ["github-installations"] as const,
  githubRepositories: (installationID: number) => ["github-repositories", installationID] as const,
  githubRepositoriesRoot: ["github-repositories"] as const,
  repositoryBranches: (repoURL: string, installationID: number) => ["repository-branches", repoURL, installationID] as const,
  repositoryBranchesRoot: ["repository-branches"] as const,
  compose: (repoURL: string, installationID: number, branch: string, folder: string, file: string) => ["compose", repoURL, installationID, branch, folder, file] as const,
  service: (id: string) => ["services", id] as const,
  fileBackups: ["file-backups"] as const,
  appFileBackups: (serviceID: string, environmentID: string) => ["file-backups", serviceID, environmentID] as const,
  scheduledJobs: ["scheduled-jobs"] as const,
  appScheduledJobs: (serviceID: string, environmentID: string) => ["scheduled-jobs", serviceID, environmentID] as const,
  scheduledJobRuns: (jobID: string) => ["scheduled-jobs", "runs", jobID] as const,
  scheduledJobLog: (runID: string) => ["scheduled-job-log", runID] as const,
  storage: ["storage"] as const,
  serviceStorage: (id: string) => ["storage", id] as const,
  domains: (applicationID: string, environmentID: string, serviceID = "") => ["domains", applicationID, environmentID, serviceID] as const,
  variables: (applicationID: string, environmentID: string, serviceID = "") => ["variables", applicationID, environmentID, serviceID] as const,
  deployments: (serviceID = "", environmentID = "", applicationID = "") => ["deployments", { serviceID, environmentID, applicationID }] as const,
  deploymentList: (filters: DeploymentFilter = {}) => ["deployments", "list", filters] as const,
  deployment: (id: string) => ["deployments", id] as const,
}
