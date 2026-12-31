# HostForge Management API v2

All management endpoints require a session cookie, or `Authorization: Bearer <HOSTFORGE_API_TOKEN>` for scripts. A browser that sends a change from another address than the dashboard gets `403` with `cross_origin_request`. `sudo hostforge new-api-token` replaces the token and restarts HostForge. Errors use `{"status":"error","error":"code","message":"optional","fields":{}}`.

Collection fields are always JSON arrays. Empty applications, services, deployments, metrics, events, GitHub resources, domains, variables, and observability results return `[]`, never `null`. The frontend API adapter also normalizes nullable collection fields for safe upgrades from older server builds.

## Authentication and bootstrap

- `GET /auth/methods?address=<origin>` (public: which of `password`, `github` and `secret` sign in, `github_knows_address` when GitHub is known to send people back to this address, and `setup_finished`)
- `GET|POST|DELETE /auth/session` (`POST` with the `code` of a sign-in link signs in once and ends every other session; a used or old code returns `login_code_invalid`. `POST` with the `password` signs in, or returns `wrong_password`. `POST` with the bearer token signs in while there is no password and no GitHub account, and returns `admin_secret_off` after that. `DELETE` ends the session on the server)
- `POST /auth/github` (`link: true` links the account and needs a session; `choose_account: true` lets GitHub ask which account. The answer has the `url` on GitHub)
- `POST /auth/github/callback` (`code` and `state` from the address that GitHub sent the browser back to. Another account returns `github_account_refused` with its name in `message`)
- `GET /api/access` (the `name` of the owner, the linked GitHub `account` or null, `password_set_at` or null, and the `sessions` that still count)
- `PUT /api/access/name` (`name`, up to 60 characters, or empty) and `PUT /api/access/password` (`password`, 12 characters or more. It ends every session except this one)
- `POST /api/access/link` (the `code` of a new sign-in link, for a browser that moves to another address of this server)
- `DELETE /api/access/sessions` (every session except this one) and `DELETE /api/access/sessions/:sessionID`
- `GET|PATCH /api/onboarding` (a change has one of `platform_domain`, `free_address: true` for the sslip.io address of the dashboard, or `finished: true` to end the setup. The first live app also ends it)
- `GET /api/github/webhook` (`state` is `reached`, `failed` with the reason of GitHub, `unknown`, or `local` for a computer that GitHub cannot reach)
- `GET /api/system/status`. `update` is `null`, or the newest release (`version`, `url`) when it is newer than this server.
- `GET /api/system/host/snapshot`
- `GET /api/system/host/history?points=120`

## Applications, environments, and services

The dashboard calls an application a **project**, and a service of type `application` an **app**. The API keeps the older names.

- `GET|POST /api/applications`
- `GET|PATCH|DELETE /api/applications/:applicationID`
- `GET|POST /api/applications/:applicationID/environments`
- `PATCH /api/applications/:applicationID/environments/:environmentID`
- `GET|POST /api/applications/:applicationID/services`
- `GET|PATCH|DELETE /api/services/:serviceID`
- `GET|PATCH /api/services/:serviceID/environments/:environmentID`
- `GET /api/storage` (`folders` of every app, in the same form as below)
- `GET|POST /api/services/:serviceID/storage` (`folders`, each with `path`, the names of its app and project, and `volumes`: the environments that have it, with `size_bytes` when Docker knows it; POST takes `path`, and can return `invalid_storage_path` or `duplicate_storage_path`. A new folder works from the next deploy.)
- `DELETE /api/services/:serviceID/storage/:folderID` (the files are deleted for good as soon as no container has them, which is after the next deploy)
- `GET /api/repositories/branches?repo_url=...&installation_id=...`
- `GET /api/repositories/compose?repo_url=...&installation_id=...&branch=...&root_directory=...&compose_file=...` (what HostForge would run for the Compose file of a branch. `compose` has `file`, empty when there is none; `parts`, each with `name`, `image` (empty for a part from the code), `keeps`, `ports` and `ends`; the suggested `public_part`; `needs`, the variables without a value; and `problems` with `line`, `part` and `message`. A file with problems has no parts)

An app with `runtime` `compose` runs the parts of its Compose file. `public_part` names the part that gets the address; empty means that HostForge picks it. `compose_file` is the path of the file from `root_directory`; empty means that HostForge looks for the usual names. Another path than one of a `.yml` or `.yaml` file inside that folder returns `invalid_compose_file`. `internal_port` is the port of that part. In the detail of the service, `current_container` then has `parts` (`name`, `public`, `status` and `runtime`), and its own `runtime` is the one of the worst part, named in `part_down`. Adding a storage folder to such an app returns `storage_in_compose_file`, because its volumes come from the file. The live log takes `part` for the log of one part; without it, every line starts with the name of its part.

Every application is created with production and staging. Creating an additional environment also creates a binding for every existing service in one transaction. A migrated staging binding intentionally has no branch.

Application collection rows include `environment_health`, `service_count`, `healthy_service_count`, `domain_count`, and `latest_deployment`. Service detail includes environment binding state, the active release, persisted container state, domains, and the public Caddy URL when configured.

Creating a service, or changing its source through `PATCH`, verifies that `github_installation_id` identifies a known, active installation and that `repo_url` is present in the installation's live GitHub repository list. Changing an environment binding branch verifies that the branch still exists in that repository. Non-source service edits, unchanged bindings, and an empty staging branch do not require GitHub availability. Validation failures use stable `fields` entries with `github_installation_required`, `github_installation_not_found`, `github_installation_suspended`, `repository_not_accessible`, or `branch_not_accessible`; upstream GitHub failures return `502` without persisting the requested change.

## Database services

Database operations run on the generic operations queue (ADR-0002 §4). Two
consequences are visible through this API:

- A second action on a database that is already busy is **accepted and
  queued**, not rejected. It runs once the operation ahead of it finishes.
  Operations sharing a database are serialised when they are claimed, so only
  one ever runs at a time. Previously such a request failed with
  `database operation already in progress`.
- `GET /api/database-operations/:operationID` and the `database_operations`
  array in the service response are unchanged in shape, fields, and status
  values. Clients that poll while `status` is `queued` or `running` keep
  working as before — but more than one operation can now be outstanding, so
  a client showing "the active operation" should prefer the `running` one.

- `GET /api/databases` lists every database in every project and environment that is not deleted, in one request: status, `storage_used_bytes`, `last_backup`, `backup_schedule` with `backup_timezone`, `backup_destination` and `next_backup_at` (absent when no schedule is on), `outside_access`, and `current_operation` while work waits or runs.
- `GET /api/database-engines`
- `POST /api/applications/:applicationID/database-services`
- `GET /api/services/:serviceID`
  For an app, `environment_states[].current_container.runtime` is what Docker
  says now: `state` (`running`, `crashing`, `stopped` or `missing`), `restarts`,
  `exit_code` and `out_of_memory`. An app counts as crashing until it stays up
  for a minute. The field is absent when Docker does not answer. `status` next
  to it is only what HostForge last did to the container.
- `GET /api/database-operations/:operationID`
- `POST /api/database-instances/:instanceID/start`
- `POST /api/database-instances/:instanceID/stop`
- `POST /api/database-instances/:instanceID/restart`
- `POST /api/database-instances/:instanceID/rotate-credentials`
- `POST /api/database-instances/:instanceID/credentials`
  Returns `url`, the private address with its password, with `Cache-Control: no-store`.
- `GET|POST /api/database-instances/:instanceID/upgrade`
- `GET /api/database-instances/:instanceID/logs?tail=200`
- `GET /api/database-instances/:instanceID/metrics`
- `DELETE /api/services/:serviceID`
- `POST /api/database-services/:serviceID/restore-deleted`
- `DELETE /api/database-services/:serviceID/purge`
- `GET|POST /api/backup-destinations`
- `PATCH /api/backup-destinations/:destinationID`
- `POST /api/backup-destinations/:destinationID/test`
- `DELETE /api/backup-destinations/:destinationID`
- `GET|PUT /api/database-instances/:instanceID/backup-policy`
- `GET|POST /api/database-instances/:instanceID/backups`
- `POST /api/database-backups/:backupID/restore`
- `DELETE /api/database-backups/:backupID`
- `GET|POST /api/database-instances/:instanceID/bindings`
- `PATCH /api/database-bindings/:bindingID`
- `DELETE /api/database-bindings/:bindingID`

Database creation accepts a server-catalog engine/version, one or more application environment IDs, a resource preset, and optional application-service connection bindings. It returns `202` with one durable provisioning operation per isolated environment instance. Clients cannot submit images, ports, volume paths, or Docker networking options.

The digest-pinned catalog provisions PostgreSQL 16–18, MySQL 8.4, MariaDB 11.4, MongoDB 8.0, Redis 8.4/8.8, and Valkey 8.1/9.0. Each engine uses its own initialization, readiness, persistence, and credential-rotation commands while sharing the same private-network and retained-volume safety model.

Instances use one encrypted credential record, named volume, network alias, and resource allocation per environment. Every app and database also joins the shared `hostforge-shared` network, so the private host name works for every app on the server. Application containers receive managed connection URLs only when an explicit binding exists in the same environment. Binding writes reject duplicate managed ownership and existing application-variable conflicts unless the caller explicitly sends `replace_existing: true`; that confirmation is scoped to the consumer service, environment, and variable key. Plaintext passwords and full connection URLs are never returned by the API or written to operation events.

Database ports are not published on the VPS. Runtime start, stop, and restart requests return `202` and are processed by the durable operation worker.

Deleting a database is final and has no waiting time. `DELETE /api/services/:serviceID` takes `{"confirmation": "<service name>", "last_backup": true}` and returns `202` with one durable delete operation for every environment. With `last_backup`, the operation first backs up each environment to the backup destination and deletes nothing when a backup fails (`database_last_backup_failed`). Then it closes outside access, removes the containers, and removes only volumes whose HostForge ownership and database-instance labels match. After that the service returns `404`. The request can fail with `database_delete_confirmation_mismatch` (`422`), `database_delete_in_progress` or `database_last_backup_unavailable` (`409`), or `database_transfer_rate_limited` (`429`). The same request also deletes a database that an older version still keeps for seven days; until its `purge_after` date, `POST /api/database-services/:serviceID/restore-deleted` brings it back.

- `GET /api/database-services/:serviceID/apps` lists the apps that have the address of the database in their variables.
- `GET /api/database-backups/deleted` lists the backups of deleted databases. Restore one with `mode: "new_service"` plus `application_id`, `environment_id` and `name`.

Backups of the files of an app (its storage folders, not the volumes of a Compose file):

- `GET /api/file-backups` returns `apps`, every app and environment with files, with the same backup fields as `GET /api/databases` and `folders` (`path`, and `size_bytes` when Docker answered in time), and `deleted`, the backups that deleted apps left.
- `GET /api/services/:serviceID/file-backups/:environmentID` returns `schedule` (`null` before the first save), `folders`, `backups` and `last_restore`.
- `PUT` on the same address saves `{"destination_id", "enabled", "schedule", "timezone", "retention_days"}`. `POST` queues a backup and returns `202`. It needs a saved schedule, which can be off.
- `GET /api/file-backups/:backupID/download` streams the files as `.tar.gz`. The connection breaks when the backup is damaged, so half a file never looks complete.
- `POST /api/file-backups/:backupID/restore` takes `{"confirmation": "<service name>"}` and returns `202`. It makes a backup of the current files, unpacks the old ones next to them, stops the app and swaps the two. It takes turns with deploys.
- `DELETE /api/file-backups/:backupID` deletes the object and the record.

One app in one environment has one backup or restore at a time (`409 file_backup_busy`). `has_files_to_back_up` in `GET /api/services/:serviceID` says whether an app has storage folders or old backups.

Cloudflare R2 destinations derive the provider endpoint from the account ID and use region `auto`; generic storage requires an HTTPS S3-compatible endpoint and region. Generic S3 additionally accepts `server_side_encryption` as empty, `AES256`, or `aws:kms`; `aws:kms` requires `sse_kms_key_id`. R2 clears these provider-specific fields. Both flows perform a write/read/delete bucket probe before encrypted credentials are persisted. Database policies validate standard five-field cron expressions and IANA timezones. Manual and scheduled backups run as short-lived, network-private containers, stream directly through gzip and chunked AES-256-GCM into multipart R2/S3 upload, verify the remote object size, and retain only the wrapped per-backup data key in SQLite. Expired objects are deleted by a retryable retention worker.

Backup restore defaults to `new_service`, which provisions an isolated target with new credentials before applying the encrypted logical backup. `replace_current` requires `target_instance_id` and a `confirmation` exactly matching the target service name. HostForge queues a fresh safety backup first, stops bound application containers during replacement, and automatically restores the safety backup if the requested restore fails. Redis and Valkey use an offline retained-volume RDB replacement; the other engines use their logical restore clients. Both modes return `202` with a durable restore operation.

Database operations are claimed with renewable database-backed leases and expose an `attempt_count` without exposing lease-owner internals. Expired leases atomically requeue the operation and its backup, restore, or upgrade companion record; each backup is linked to its owning operation so retries cannot select a different queued attempt. Backup and restore queue admission is globally bounded by `HOSTFORGE_DATABASE_TRANSFER_MAX_PER_HOUR`; an exhausted limit returns `429` with `database_transfer_rate_limited`. Runtime execution is bounded separately by `HOSTFORGE_DATABASE_OPERATION_CONCURRENCY`.

## Scheduled jobs

A job is a command that an application service runs at fixed times in one environment.

- `GET /api/scheduled-jobs` returns `jobs`, the jobs of every app.
- `GET` and `POST /api/services/:serviceID/scheduled-jobs/:environmentID` list the jobs of one app and add one. The body is `{"name", "command", "schedule", "timezone", "timeout_minutes", "enabled"}`. The schedule is a five-field cron expression, the timezone an IANA name, and the time limit 1 to 1440 minutes.
- `PUT` and `DELETE /api/scheduled-jobs/:jobID` change and delete a job. `PUT` takes the same body, with every field. A job that runs cannot be deleted (`409 scheduled_job_busy`).
- `GET /api/scheduled-jobs/:jobID/runs` returns the last 50 `runs`, newest first. `POST` queues a run and returns `202`.
- `GET /api/scheduled-job-runs/:runID/log` returns `run` and `log`, the end of its output. It also works while the job runs.
- `POST /api/scheduled-job-runs/:runID/stop` returns `202`. The run ends as `cancelled`.

A run has its own container, from the image of the live version and with the variables that are saved at that moment. One job has one run at a time, and a run that is due while the last one still runs is left out. Four jobs run at the same time on the server; more wait. A stopped app skips its scheduled runs. If HostForge was off at the time of a run, the job runs once when HostForge starts. A run that a restart of HostForge interrupts fails with `interrupted` and does not start again. Jobs and a restore of the files of the same app exclude each other (`409 scheduled_job_restore_runs`, `409 file_restore_job_runs`). So do jobs and a `replace_current` restore of a database that the app uses (`409 scheduled_job_restore_runs`, `409 database_restore_job_runs`). A deploy of such an app stays `QUEUED` until that restore is over, and the restore waits for a deploy that already runs. Services with `runtime` `compose` have no jobs (`409 scheduled_job_compose`).

`failing` says that the last run that ended by itself failed. Other values of `error_code` on a run are `scheduled_job_exit_code` with `exit_code`, `scheduled_job_timeout`, `scheduled_job_out_of_memory`, `scheduled_job_start_failed` and `scheduled_job_no_version`.

## Deployments and runtime

- `GET /api/deployments`
- `GET /api/deployments/:deploymentID`
- `POST /api/services/:serviceID/environments/:environmentID/deployments`
- `POST /api/deployments/:deploymentID/redeploy`
- `POST /api/deployments/:deploymentID/cancel`
- `POST /api/deployments/:deploymentID/rollback`
- `POST /api/services/:serviceID/environments/:environmentID/restart` (returns `service_deploying` for an app with storage while a deploy runs, because two versions must not write to the same files, and `409 service_database_restore_runs` for `stop` and `restart` while a `replace_current` restore of a database of the app runs)
- `POST /api/services/:serviceID/environments/:environmentID/stop`
- `GET /api/deployments/:deploymentID/logs`
- `GET /api/deployments/:deploymentID/logs/live`
- `GET /api/deployments/:deploymentID/steps`

Deployment filters are `application_id`, `service_id`, `environment_id`, `status`, `trigger`, `branch`, `date_from`, `date_to`, `cursor`, and `limit`. Collection responses include `next_cursor`. The cursor is an opaque deployment ID and preserves deterministic `(created_at, id)` ordering when timestamps are equal. A deployment stores its branch at queue time, so historical branch filters do not change when a binding is edited.

`commit_message` is the first line of the deployed commit's message, up to 200 characters. It is empty until HostForge has the code, and on deployments from before this field existed.

The `pre_deploy_command` of a service runs once in each new version, before it goes live. A deployment has the command that it runs in its own `pre_deploy_command`; it is empty for a rollback and for an app with `runtime` `compose`. A command that fails, or runs for more than 10 minutes, ends the deployment with `pre_deploy_failed`. Its step is `pre_deploy`.

Rollback accepts only a successful deployment with a recorded commit. It queues a new health-checked release and records the source in `rollback_of`.

The authenticated live-log WebSocket defaults to JSON frames. Its `hello` frame includes `deployment_id`, `application_id`, `service_id`, `environment_id`, source, resumability, and byte cursor metadata. Build clients reconnect with `cursor`; a truncated or rotated file emits `resync`. When a deployment becomes `SUCCESS`, `FAILED`, or `CANCELLED`, the server catches up any final bytes and emits an `end` frame containing the terminal status and final EOF offset. Container streams explicitly report `resume: false`.

## Domains and variables

- `GET /api/domains` lists every domain in every project and environment in one request, with `service_name`, `application_name` and `environment_name`.
- Domain CRUD: `/api/applications/:applicationID/environments/:environmentID/domains[/:domainID]`
- Variable CRUD: `/api/applications/:applicationID/environments/:environmentID/variables[/:variableID]`

Domain creation and updates require a target `service_id` bound to the selected application environment. A host name that Caddy refuses is rejected before it is saved. A background loop then applies the routes, so a Caddy problem does not undo the change. Variable creation may include `service_id` for an override. Secret plaintext is never returned; responses expose only metadata and `value_last4`.

Domain collection responses include DNS record guidance and optional certificate-poll metadata. Pass `check_dns=1` on a domain collection request to perform operator-triggered public A-record checks. Each check reports `ok`, `pending`, `unknown`, or `lookup_error`, the expected server IPv4, and the IPv4 addresses observed. `publish_state` says if Caddy routes the domain now: `published`, `unpublished` or `invalid`. `ssl_status` is only about its certificate.

## Events, observability, and metrics

- `GET /api/events` lists what happened, newest first. Filters: `application_id`, `service_id`, `type`, `date_from`, `date_to`, `group` (`projects`, `domains`, `databases`, `backups` or `settings`) and `result` (`ok` or `failed`). `feed=activity` leaves out deployments and database work that only waits. `cursor` opens the next page.
- `GET /api/observability/summary?hours=24`: requests to HostForge, up to 720 hours
- `GET /api/observability/server?hours=24`: CPU, memory, disk and network history of the server, one number per minute, kept for 30 days
- `GET /api/observability/request-history?hours=24`: requests to HostForge per minute and their p95 time, kept for 30 days
- `GET /api/observability/deploys?hours=24`: how many deploys ended and failed, and how long they and their steps took. Filters: `application_id` and `service_id`
- `GET /api/observability/requests`
- `GET /api/observability/deploy-steps`
- `GET /api/services/:serviceID/environments/:environmentID/metrics?points=360`

Service metrics are sampled by the server every 10 seconds for each running active container and retained in SQLite, capped at 720 samples per service/environment binding. Reading the endpoint does not trigger collection. Responses include the newest `sample`, oldest-first `samples`, `sample_interval_seconds`, and stale metadata when the service is stopped or collection is delayed.

Event filters are `application_id`, `service_id`, `type`, `date_from`, `date_to`, `cursor`, and `limit`.

Request filters are `application_id`, `service_id`, `environment_id`, `method`, `status_class`, `date_from`, `date_to`, `cursor`, and `limit`. Valid status classes are `success`, `client_error`, and `server_error`.

Deployment-step filters are `application_id`, `service_id`, `environment_id`, `status`, `date_from`, `date_to`, `cursor`, and `limit`. Event, request, and deployment-step collection responses include a stable ID-based `next_cursor`.

Persisted HTTP request records include resolved `application_id`, `service_id`, and `environment_id` when the request targets a v2 resource.

## GitHub App and settings

- `GET|DELETE /api/github/app`
- `POST /api/github/app/manifest`
- `POST /api/github/app/manifest/exchange` with the `code` and `state` that GitHub sends back. Only the client that asked for the manifest can use it, because it needs the cookie of that answer. Without it: `400 github_setup_not_started_here`
- `GET /api/github/installations`
- `POST /api/github/installations/sync`
- `GET /api/github/installations/:installationID/repositories`
- `GET /api/settings`
- `PATCH /api/settings` (changes only the given ones of `app_memory_bytes`, `app_cpu_millis`, `deploy_concurrency`, `session_ttl_minutes`, `cleanup_hours`, `images_kept`, `build_log_days`, `build_cache_bytes` and `app_log_bytes`; a limit of `0` is no limit, and `0` hours is no automatic cleanup; a value that cannot work returns `invalid_server_settings` with `fields`)
- `GET /api/settings/platform-dns?domain=` (looks up the DNS records of the platform domain, or of `domain` before a change to it; changes nothing)
- `PATCH /api/settings/platform-domain`
- `GET|POST /api/settings/cleanup` (`running`, and `last`: the time, `freed_bytes`, the number of each thing removed, and `failed` with the parts that did not work; POST starts a cleanup, does not wait for its end, and returns `cleanup_running` when one runs)
- `GET|POST /api/settings/notifications` (a new channel has `name`, `messages`: any of `deploy_failed`, `deploy_worked`, `app_crashed`, `backup_failed` and `disk_low`, `kind`, and `settings` for that kind: `webhook` for `slack` and `discord`; `bot_token` and `chat_id` for `telegram`; `host`, `port`, `username`, `password`, `from` and `to` for `email`. It is saved only when a first message arrives, and no answer holds a secret)
- `PATCH|DELETE /api/settings/notifications/:channelID` (changes `name` and `messages` together; with `settings` it also changes where they go, after a test, and an empty secret keeps the saved one)
- `POST /api/settings/notifications/:channelID/test`
- `POST /api/settings/actions/caddy-validate`
- `POST /api/settings/actions/caddy-sync`
- `POST /api/settings/actions/refresh-status`
- `POST /api/settings/actions/detect-public-ipv4`

GitHub App is the only private-source credential model. There are no public project, PAT, or SSH management endpoints.

## Migration safety

Before the application/service cutover is applied to an existing SQLite database, HostForge creates `<database>.pre-application-model.bak`. Each migration and its schema-version record run in one transaction. Migration tests cover populated legacy deployments, containers, domains, secrets, GitHub installation references, and observability rows.
