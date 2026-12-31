# ADR-0002: HostForge architecture restructure

**Status:** proposed
**Supersedes:** the unimplemented intent in `internal/app/doc.go` and `internal/workers/doc.go`
**Context date:** 2026-08-29

Covers the operations queue, reconcilers, storage split, workload substrate, sandboxes, identity, domains and TLS, licensing, versioning, and the API contract that gates the UI rebuild.

**Reading order.** §1–2 for context, §9 for the phase plan, then the section for whatever phase you are on. §D below is the short version.

---

## D. Decision register

Every decision below is settled. Do not reopen without new information.

| # | Decision | Section |
| --- | --- | --- |
| D1 | Single host, permanently. No multi-node, no broker, no Postgres control plane | §1, §10 |
| D2 | SQLite stays the source of truth. Split read/write handles; WAL required | §1, §7 |
| D3 | One `operations` table with `lock_key` and `priority`. Deploys move onto it | §4, §20.2 |
| D4 | Deploys use `max_attempts = 1`. Interrupted deploys fail cleanly; no resume | §4.3 |
| D5 | Workers write state; reconcilers touch the outside world. Caddy leaves the deploy path | §3.1, §5, §6 |
| D6 | A Caddy failure never rolls back a healthy deploy. Domains degrade to `unpublished` or `invalid` | §6.2, §19 |
| D7 | Shared workload substrate, distinct domain tables. Not one god table | §11.2 |
| D8 | Sandboxes launch from the last successful deployment image. No build by default | §12.2 |
| D9 | Control-plane config is authoritative. `hostforge.toml` is optional, prefills at creation, read directly only for previews | §15 |
| D10 | Never persist a guessed default. Empty means "resolve at deploy time" | §15.6 |
| D11 | Railpack owns the build (`railpack.json`); HostForge owns the platform. No competing build format | §15.7 |
| D12 | GitHub App login, three roles, stateful sessions, hashed named API tokens | §16 |
| D13 | sslip.io is the zero-config default. DNS-01 wildcard is an optional upgrade, never required | §22.2, §22.3 |
| D14 | Wildcard certificates are obtained by HostForge via `lego`, not by a custom Caddy build | §22.5 |
| D15 | Hostnames derive from service identity, never deployment identity | §22.3 |
| D16 | Apache-2.0. Commercial hosting permitted; attribution required | §23 |
| D17 | Semver from now on, git tags authoritative, `0.MINOR` may break | §24 |
| D18 | The API contract is a design input, not documentation. OpenAPI gates the UI rebuild | §21 |

---

## 1. Locked constraints

These are settled and everything below assumes them:

1. **Single host, permanently.** HostForge is a self-hosted Vercel/Render for one VPS. There is no multi-node roadmap.
2. **SQLite is the source of truth.** Docker, Caddy, and BuildKit hold derived state only.
3. **One server process.** Coordination may use in-process primitives; leases exist for crash recovery, not for contention between nodes.
4. **Forward-only migrations.** No rewriting of applied migration files.

Consequence of (1) and (3): we do not need distributed locking, work stealing, or host-aware scheduling. We need *durability across restarts*, which is the actual defect today.

---

## 2. Problem statement

The codebase contains two incompatible execution models.

**Databases** use a durable queue: `database_operations` with claim, lease, renewal, requeue-on-expiry, and configurable concurrency. This is correct.

**Deployments** — the primary product surface — use fire-and-forget goroutines launched from HTTP handlers and the webhook handler, rooted at `context.Background()`, with cancellation held in an in-memory map. This yields four defects:

| Defect | Consequence |
| --- | --- |
| No durable queue | `QUEUED` / `BUILDING` deployments orphaned forever on restart; no reconciliation exists |
| No concurrency control | N webhook pushes launch N simultaneous BuildKit builds on one VPS |
| In-memory cancellation | Cancel is lost across restart and cannot work cross-process |
| Caddy sync inside the deploy path | A Caddy failure unwinds `ActivateServiceDeployment` and destroys a healthy running container |

Additionally, `SyncCaddyRoutes` rewrites the entire generated config from a global query and shells out `caddy reload`, with no mutex. Two concurrent deploys can interleave write-and-reload; the README's claim of atomic upstream flips holds only for one deploy at a time.

The root cause was oversight, not a technical constraint. Databases were built later and better.

---

## 3. Target architecture

### 3.1 Layering

```mermaid
flowchart TD
    A["cmd/server<br/>wiring only"] --> B["internal/app<br/>router, middleware, handlers"]
    B -->|"write intent, return 202"| C[("operations<br/>SQLite")]
    C -->|"claim + lease"| D["internal/workers<br/>queue runtime + handler registry"]
    D -->|"one transaction"| E[("desired state<br/>SQLite")]
    E -->|"coalesced notify"| F["internal/reconcile<br/>caddy · docker-gc"]
    F --> G["Caddy / Docker / BuildKit"]
    D --> G
```

The invariant that makes this work:

> **Workers write state. Reconcilers touch the outside world.**

A worker may create containers and images (it owns the build), but it must never mutate edge routing. No HTTP handler and no worker calls `SyncCaddyRoutes`.

### 3.2 Package responsibilities

| Package | Owns | Must not |
| --- | --- | --- |
| `cmd/server` | Flag parsing, config load, dependency construction, graceful shutdown | Contain handlers or business logic |
| `internal/app` | Router, auth middleware, request context, handlers | Spawn goroutines; call Docker/Caddy directly |
| `internal/workers` | Claim loop, lease renewal, dispatch, handler registry, cancellation polling | Know about HTTP |
| `internal/services` | Domain logic (deploy steps, provisioning, rotation) | Spawn its own background loops |
| `internal/reconcile` | Caddy convergence, Docker GC, cert polling | Be called synchronously from a request |
| `internal/repository` | Persistence, read/write handle split | Hold open transactions across network or Docker calls |
| `internal/{docker,caddy,git,github,railpack}` | Thin adapters over external systems | Contain policy |

`cmd/server/main.go` is currently 911 lines holding routes, webhook parsing, session handling, a rate limiter, and worker startup. After extraction it should be under 150.

---

## 4. The operations table

One table replaces `database_operations` and absorbs deploys.

```sql
CREATE TABLE operations (
  id                  TEXT PRIMARY KEY,
  kind                TEXT NOT NULL,      -- deploy | db_provision | db_backup | db_restore
                                          -- | db_rotate | db_upgrade | gateway_*
  lock_key            TEXT NOT NULL,      -- serialization scope
  payload             TEXT NOT NULL,      -- JSON, kind-specific
  status              TEXT NOT NULL,      -- queued|running|success|failed|cancelled
  progress_percent    INTEGER NOT NULL DEFAULT 0,
  attempt             INTEGER NOT NULL DEFAULT 0,
  max_attempts        INTEGER NOT NULL DEFAULT 1,
  available_at        TEXT NOT NULL,      -- scheduling + backoff
  lease_owner         TEXT,
  lease_expires_at    TEXT,
  cancel_requested_at TEXT,
  error_code          TEXT,
  error_message       TEXT,
  -- denormalised for filtering/UI
  application_id      TEXT,
  service_id          TEXT,
  environment_id      TEXT,
  deployment_id       TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

CREATE INDEX operations_claim_idx  ON operations(status, available_at);
CREATE INDEX operations_lock_idx   ON operations(status, lock_key);
CREATE INDEX operations_scope_idx  ON operations(service_id, environment_id, created_at DESC);
```

### 4.1 lock_key conventions

| Kind | lock_key | Effect |
| --- | --- | --- |
| `deploy` | `svc:<service_id>:<environment_id>` | Serial per service+env, parallel across services |
| `db_provision`, `db_backup`, `db_restore`, `db_upgrade` | `dbi:<instance_id>` | Serial per database instance |
| `db_rotate` | `dbi:<instance_id>` | Cannot interleave with a backup on the same instance |
| `gateway_*` | `gw:<engine>` | Serial per gateway endpoint |

This is the single knob that fixes the thundering-herd problem. Ten pushes to one service queue; ten pushes to ten services run in parallel up to pool size.

### 4.2 Claim query

```sql
UPDATE operations
   SET status           = 'running',
       lease_owner      = :worker,
       lease_expires_at = :now_plus_lease,
       attempt          = attempt + 1,
       updated_at       = :now
 WHERE id = (
   SELECT o.id
     FROM operations o
    WHERE o.status = 'queued'
      AND o.available_at <= :now
      AND NOT EXISTS (
            SELECT 1 FROM operations r
             WHERE r.status   = 'running'
               AND r.lock_key = o.lock_key
          )
    ORDER BY o.created_at
    LIMIT 1
 )
RETURNING *;
```

Single statement, so it is atomic under SQLite's write lock. No `SELECT`-then-`UPDATE` race.

### 4.3 Boot recovery

On startup, before workers start:

```sql
-- reclaim leases from a crashed process
UPDATE operations
   SET status = 'queued', lease_owner = NULL, lease_expires_at = NULL
 WHERE status = 'running'
   AND (lease_expires_at IS NULL OR lease_expires_at < :now)
   AND attempt < max_attempts;

-- operations that cannot be safely resumed
UPDATE operations
   SET status = 'failed', error_code = 'interrupted'
 WHERE status = 'running' AND attempt >= max_attempts;
```

**Deploys use `max_attempts = 1`.** A deploy interrupted mid-flight leaves a partially built image and possibly a running candidate container; resuming it is not safe. It is marked `failed / interrupted`, the Docker GC reconciler sweeps the orphaned candidate by label, and the operator retriggers. This is simpler and more honest than attempting resume.

Database operations keep their existing retry semantics.

Also on boot: any `deployments` row still in `QUEUED` or `BUILDING` with no live operation is marked `FAILED` with `interrupted`. Today nothing does this.

### 4.4 Cancellation

```
POST /api/operations/{id}/cancel
   └─ UPDATE operations SET cancel_requested_at = now WHERE id = ? AND status IN ('queued','running')
```

The worker's lease-renewal ticker already runs every 30s; extend it to read `cancel_requested_at` on the same poll and cancel the operation context when set. Step boundaries in the deploy handler check `ctx.Err()` as they already do.

This removes `deploymentCancels`, `deploymentCancelMu`, `registerDeploymentCancel`, `unregisterDeploymentCancel`, and `cancelDeploymentExecution` from the server struct.

---

## 5. Deploy pipeline

```mermaid
sequenceDiagram
    participant C as Client / Webhook
    participant A as internal/app
    participant Q as operations
    participant W as deploy worker
    participant DB as SQLite state
    participant R as caddy reconciler
    participant G as docker GC

    C->>A: POST deploy
    A->>DB: create deployment (QUEUED)
    A->>Q: INSERT operation(kind=deploy, lock_key=svc:env)
    A-->>C: 202 {operation_id, deployment_id}

    W->>Q: claim (lock_key free)
    W->>W: clone → build → run candidate → health
    W->>DB: TX — deployment=SUCCESS, binding.active=new,<br/>prev container=PENDING_REMOVAL
    W->>R: notify (non-blocking)
    W->>Q: mark success

    R->>DB: read desired routes
    R->>R: render → hash → skip if unchanged
    R->>R: write atomic → validate → reload
    Note over R: on failure: domains=unpublished,<br/>backoff, retry. Deploy stays SUCCESS.

    G->>DB: find PENDING_REMOVAL + orphaned candidates
    G->>G: stop and remove by label
```

### 5.1 What moves out of the deploy path

| Today | After |
| --- | --- |
| `SyncCaddyRoutes` + `caddy reload` inline | caddy reconciler |
| Rollback of `ActivateServiceDeployment` on Caddy failure | deleted — no longer needed |
| `cleanupCandidate` on each failure branch | docker GC by label |
| Previous-container `StopAndRemove` | docker GC by label |
| `EnsurePlatformServiceDomain` inline | stays (it is a state write, correctly placed) |

The cutover transaction becomes the only thing that must be atomic, and SQLite gives that for free.

### 5.2 Log streaming is unaffected

Build logs are file-backed at `job.LogsPath` with resumable WebSocket streaming. The worker writes to the same path the handler would have. `deployment_logs_live.go` needs no change. This was the one plausible blocker to moving deploys onto a queue, and it is not one.

---

## 6. Caddy as a reconciler

### 6.1 Why eventually consistent

Current behaviour: a Caddy reload failure marks the deployment `FAILED`, restores the previous active deployment, and destroys a container that is running and passing health checks. The user loses a good deploy because of an edge-routing hiccup.

The v2 migration doc already defines the correct concept — a healthy container with no published domain is **`unpublished`**, not failed. Lean into it.

### 6.2 Design

```mermaid
flowchart LR
    N["notify chan<br/>(buffered, size 1)"] --> L["reconcile loop<br/>single goroutine"]
    T["ticker 30s"] --> L
    L --> D[("desired routes<br/>from SQLite")]
    D --> H["render + hash"]
    H -->|"unchanged"| S["skip"]
    H -->|"changed"| V["write atomic → validate → reload"]
    V -->|ok| M["domains = published"]
    V -->|fail| U["domains = unpublished<br/>exponential backoff"]
```

Properties this buys:

- **Serialization by construction.** One goroutine, so no mutex and no interleaved reload.
- **Burst coalescing.** A buffered channel of size 1 with a non-blocking send means twenty deploys finishing together produce one reload.
- **Idempotent and self-healing.** The periodic tick reconverges after a failed reload or a manual edit, with no operator action.
- **No-op detection.** Hash comparison avoids reloading Caddy when nothing changed.

### 6.3 Targeted route updates (later, optional)

`caddy reload` on the full root config is heavy for a one-route change. Caddy's admin API supports `PATCH /config/apps/http/servers/.../routes/...`. Worth doing once route count is high enough to matter; not required for correctness. Full-config reload with hash-skip is fine at current scale.

---

## 7. Storage

### 7.1 Read/write handle split

```mermaid
flowchart LR
    S["repository.Store"] --> RD["readDB<br/>MaxOpenConns = N (4–8)"]
    S --> WR["writeDB<br/>MaxOpenConns = 1"]
    RD --> F[("hostforge.db<br/>WAL")]
    WR --> F
```

`Store` gains two handles. All `SELECT` paths use `readDB`; all `INSERT`/`UPDATE`/`DELETE`/`BeginTx` use `writeDB`. WAL permits concurrent readers alongside one writer, so read traffic stops queuing behind writes.

**Precondition:** WAL must actually be enabled. Verify on a live host with `PRAGMA journal_mode;` before making this change. With WAL off, `MaxOpenConns(1)` is the only thing preventing lock errors and the split would regress.

### 7.2 DSN correction

Current:

```
file:<path>?_busy_timeout=5000&_journal_mode=WAL&_pragma=foreign_keys(1)
```

`_busy_timeout` and `_journal_mode` are `mattn/go-sqlite3` syntax. The driver in use is `modernc.org/sqlite`, which reads `_pragma=`. Only `foreign_keys` is currently applied. Correct form:

```
file:<path>?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)
```

`synchronous(NORMAL)` is the standard companion to WAL and is safe for this workload.

### 7.3 N+1 in the deployments list

`deploymentToV2WithContext` issues roughly five queries per row (`GetService`, `GetApplication`, `GetEnvironment`, `GetServiceEnvironment`, `ListServiceDomains`). At the default limit of 100 rows and a 5-second UI poll, that is ~500 serialized queries every 5s per open tab.

Replace with one joined query in `ListServiceDeploymentsFiltered` returning service, application, and environment names plus the active flag, and a second batched query for domains keyed by `(service_id, environment_id)`. Two queries total.

### 7.4 Transaction discipline

No transaction may remain open across a Docker call, an HTTP call, or a `caddy` subprocess invocation. With `writeDB` at `MaxOpenConns(1)`, one such transaction stalls every write in the process. Audit the 27 `BeginTx` sites, particularly in `database_gateways.go`, against this rule.

---

## 8. Correctness fixes to land regardless

### 8.1 SQL string concatenation

`internal/repository/store.go:53` and `internal/repository/platform_events.go:127`:

```sql
'Deployment '+lower(?)
```

SQLite `+` is arithmetic. This expression evaluates to `0`. Every deployment status event has `message = "0"`, and `web/src/application-activity.tsx` renders it directly. Use `||`.

Backfill is optional; the message is reconstructible from `event_type` and `status`.

### 8.2 Shared Docker client

There are 26 `docker.NewClient` call sites outside tests, each constructing and closing a client. Construct one in `cmd/server`, inject it, and close it on shutdown.

### 8.3 WebSocket origin check

`CheckOrigin: func(_ *http.Request) bool { return true }` accepts upgrades from any origin. Restrict to the configured platform domain and loopback.

> **Changed after 0.10.0:** only the address of the dashboard itself may connect. Apps have names under the platform domain, so that domain is not safe to trust (`cmd/server/browser_protection.go`).

### 8.4 Login rate limiting

`/auth/session` trades the API token for a session cookie and has no rate limit, while the webhook endpoint does. Apply the existing `fixedWindowLimiter` to it.

### 8.5 Session revocation

Sessions are stateless HMAC with a nonce that is generated and discarded. There is no revocation short of rotating `SessionSecret`. Persist the nonce as a session id so logout and forced-invalidation are possible.

---

## 9. Sequencing

Each phase ships independently and leaves the system working.

| Phase | Scope | Risk | Notes |
| --- | --- | --- | --- |
| **0** | DSN pragmas, `||` fix, WAL verification, shared Docker client, WS origin check, login rate limit, **resource limits on app containers (§14.2)**, **graceful shutdown (§20.1)**, **required encryption key + canary (§20.4)**, **control-plane snapshot + per-migration backup (§17)**, **LICENSE + module path (§23)**, **tagging and release pipeline (§24)**, **doc/marketing Nixpacks cleanup + CI guard (§24.7)**, **delete `cmd/cli` (§24.8)**, **persist the Railpack plan per deployment (§15.6)** | Low | Bug fixes, safety nets, and project hygiene. No structural change. Land first |
| **1** | `operations` table (with `priority`, §20.2) + `internal/workers` runtime; port `database_operations` onto it behind a compatibility shim. **Test harness and consumer-side interfaces (§20.3)** | Medium | Behaviour-preserving; proves the runtime on the subsystem that already works. The harness must exist before Phase 2 |
| **2** | Move deploy/redeploy/rollback/webhook onto the queue; delete the cancel map. **Docker + image GC reconciler (§14.3)** | Medium | The core defect fix. Requires boot recovery from §4.3 |
| **3** | Extract `internal/reconcile/caddy`; remove Caddy from the deploy path; introduce `unpublished` and `invalid` (§19). **Tier 0 sslip.io default + tier 1 platform domain (§22.3, §22.4)** | Medium | Can be done before Phase 2 if preferred. Tier 2 wildcard (§22.5) is independent and can land later |
| **4** | Read/write handle split, N+1 removal, **buffered observability writer (§18)** | Low | Gated on WAL confirmation from Phase 0 |
| **5** | Extract `internal/app`; shrink `cmd/server` | Low | Mechanical; do after the behaviour is settled |
| **6** | **Identity: users, sessions, api_tokens, roles, audit actor (§16)** | Medium | Own phase. Sandboxes and previews both want a real creator identity |
| **7** | **Typed responses, standard envelopes, OpenAPI spec + contract test (§21)** | Medium | Gate for the UI rebuild. Generates the TypeScript client |
| **8** | Workload substrate (§11), sandboxes (§12), then the §13 roadmap | Medium | Feature work begins only here |

Phases 2 and 3 are the ones that fix the known defects. Phase 0 is cheap and can land this week. Phase 7 is the handoff point for the frontend rewrite.

---

## 10. What this explicitly does not do

- **No multi-host support.** Single host is the product.
- **No message broker.** SQLite is the queue. Adding Redis or NATS to a single-host self-hosted product is a deployment burden with no payoff here.
- **No Postgres for the control plane.** SQLite with WAL and correct pragmas is sufficient and is a genuine operational advantage for self-hosting.
- **No deploy resume.** Interrupted deploys fail cleanly and are retriggered.
- **No targeted Caddy admin-API patching in v1.** Full reload with hash-skip is adequate at current scale.

---

## 11. The workload substrate

### 11.1 Why this section exists

The next planned feature is **sandboxes**: ephemeral containers for quick dev testing. Built the obvious way, sandboxes become a third fully parallel vertical alongside apps and databases — a third schema, a third lifecycle, a third worker, a third place to forget hardening.

The divergence between the two existing verticals is already measurable:

| Concern | Databases (`docker/persistent.go`) | Apps (`docker/runtime.go`) |
| --- | --- | --- |
| Memory limit | set | **none** |
| CPU limit (`NanoCPUs`) | set | **none** |
| `PidsLimit` | — | **none** |
| `CapDrop: ALL` | yes | no |
| `ReadonlyRootfs` | yes | no |
| Tmpfs `/tmp` with `noexec,nosuid` | yes | no |
| Durable operation queue | yes | no (see §2) |
| Reconciliation loop | yes | no |

Apps — the primary product — are the *less* hardened of the two. Adding a third vertical without fixing this multiplies the problem.

### 11.2 The abstraction

```mermaid
flowchart TD
    subgraph D["domain layer — distinct, keep separate"]
        A["apps<br/>build → image → run"]
        B["databases<br/>image → run + volume"]
        S["sandboxes<br/>image → run + TTL"]
        J["jobs / cron<br/>image → run → exit"]
        P["previews<br/>app + ephemeral env"]
    end
    D --> W["workload substrate"]
    W --> R1["runtime<br/>limits · hardening · labels"]
    W --> R2["networking<br/>per-env networks · aliases"]
    W --> R3["routing<br/>domains · caddy reconciler"]
    W --> R4["operations queue<br/>§4"]
    W --> R5["observability<br/>logs · metrics · events"]
    W --> R6["lifecycle<br/>GC · reaper · reconcile"]
    W --> R7["secrets<br/>envcrypt · env vars"]
```

**This is deliberately not a single `workloads` table.** Apps and databases differ in ways that matter: apps build from source and are disposable, databases have volumes and backups and must never be casually destroyed. Collapsing their domain models would be a worse mistake than the duplication it replaces.

What unifies is the substrate: one `RunOptions` type with limits and hardening as required fields, one operations queue, one GC reconciler, one metrics sampler, one log path convention, one labelling scheme.

### 11.3 Unified RunOptions

```go
type RunOptions struct {
    ImageRef       string
    ContainerName  string
    NetworkName    string
    NetworkAliases []string
    Labels         map[string]string
    Env            []string

    // Port publishing — nil for workloads that expose nothing (jobs)
    Port *PortBinding

    // Required. Zero values are rejected, not defaulted to unlimited.
    Limits ResourceLimits

    // Hardening profile — selected by workload kind, never ad hoc
    Profile SecurityProfile

    Volumes       []VolumeMount
    RestartPolicy string
    Command       []string   // jobs and one-off tasks
}

type ResourceLimits struct {
    MemoryBytes    int64
    CPUMillis      int
    PidsLimit      int64
    EphemeralDisk  int64
}
```

`RunContainer` returns an error when `Limits` is zero-valued. That single check is what prevents the app path from silently regressing to unlimited again.

Security profiles: `profileApp`, `profileDatabase`, `profileSandbox`, `profileJob`. Each is a named constant, defined once, reviewed once.

---

## 12. Sandboxes

### 12.1 Product shape

An ephemeral container for quick dev testing. Target audience is a developer who knows what they are doing and wants a throwaway environment in seconds without touching their production service.

- Launches from an image, gets a URL and a shell, dies on TTL.
- Default TTL 2 hours, extendable, hard maximum 24 hours.
- No persistent volume. Anything worth keeping is not a sandbox.

### 12.2 The cheap path: no build

The design decision that makes sandboxes viable on a small VPS is **do not build by default.** A sandbox launches from the image of the last successful deployment for that service and environment.

```mermaid
flowchart LR
    D["last SUCCESS<br/>deployment"] -->|image_ref| SB["sandbox container"]
    SB --> U["sandbox-abc123.&lt;platform-domain&gt;"]
    SB --> T["exec/TTY over WebSocket"]
    R["reaper operation<br/>available_at = now + ttl"] -->|on fire| SB
```

Cold start becomes container-start latency, not build latency. No registry, no BuildKit invocation, no cache growth. An explicit "sandbox from branch X" builds a fresh image and is a slower, opt-in path.

### 12.3 Composition with existing primitives

| Sandbox need | Existing primitive |
| --- | --- |
| TTL expiry | operation with `kind = sandbox_reap`, `available_at = now + ttl` |
| Serialised lifecycle | `lock_key = sbx:<sandbox_id>` |
| Public URL | `domains` row of kind `sandbox` + caddy reconciler (§6) |
| Reach the staging DB | join the existing per-environment Docker network |
| Isolated clean room | dedicated network, no environment join |
| Shell | `docker exec` with TTY, framed over the existing `deploylogs/wsproto.go` WebSocket protocol |
| Logs | existing container-log streaming path |
| Cleanup on crash | Docker GC reconciler, by label |

Nothing here is new infrastructure. Sandboxes are an assembly of things the substrate already provides — which is the test of whether the substrate is correct.

### 12.4 Sandbox-specific rules

- `profileSandbox`: `CapDrop: ALL`, no Docker socket, `PidsLimit` set, tmpfs `/tmp`, no privileged, no host network.
- Hard-capped memory and CPU, defaults deliberately small (256MB / 500m) and operator-overridable.
- `RestartPolicy: "no"` — a crashed sandbox stays dead and is reaped.
- Global concurrent-sandbox cap, enforced at enqueue time, so a script cannot exhaust the host.
- Reaper runs on the operations queue, so it survives restarts. A sandbox whose reaper is lost is still swept by the GC reconciler on the next tick via its `expires_at` label.

---

## 13. Feature roadmap enabled by the substrate

Ordered by cost once §11 exists. The point of the table is that most of these stop being projects and become configuration.

| Feature | New primitive required | Notes |
| --- | --- | --- |
| **Cron jobs** | none | `kind = job_run`, `available_at` = next fire. `robfig/cron/v3` is already a dependency |
| **One-off tasks** | none | Sandbox without a published port; `Command` override |
| **Release commands** | none | Operation sharing the deploy's `lock_key`, ordered before cutover. This is precisely what `lock_key` was designed for |
| **Preview environments per PR** | `pull_request` webhook handling + ephemeral environments | Sandbox lifecycle bound to PR open/close. The headline feature for Vercel parity |
| **App volumes** | `volumes` table + attach | Volume plumbing exists for databases; generalise it |
| **Volume backups to S3** | none | `backup_destinations` and the AWS transfer manager already exist |
| **Notifications** (deploy failed, OOM, cert expiry) | notifier reconciler | Consumes `platform_events`, which already exists. Webhook / Discord / email sinks |
| **Multi-service dependency ordering** | `service_dependencies` table | Per-environment and shared networks already exist; only ordering is missing |
| **Autoscaling / replicas** | scheduler changes | Explicitly deferred — conflicts with single-host simplicity |

### 13.1 Preview environments

The most valuable item, and nearly free once sandboxes exist:

```mermaid
sequenceDiagram
    participant GH as GitHub
    participant A as internal/app
    participant Q as operations
    participant W as worker
    participant R as caddy reconciler

    GH->>A: pull_request opened
    A->>A: create ephemeral environment (kind=preview)
    A->>Q: operation(kind=deploy, lock_key=svc:env)
    W->>W: build + run + health
    W->>R: notify
    R->>R: publish pr-42-<svc>.<platform-domain>
    A->>GH: comment preview URL

    GH->>A: pull_request closed
    A->>Q: operation(kind=env_teardown)
    W->>W: stop containers, drop env, drop domains
```

Requires two things that do not exist today: `pull_request` webhook handling (only `push`, `installation`, and `installation_repositories` are handled), and environments that are not restricted to production/staging.

---

## 14. Blocking changes to land before feature work

These are not features. Each one blocks the roadmap above, and each is cheap now and expensive later.

### 14.1 Widen the environment kind constraint

Migration `0014_application_service_environments.sql`:

```sql
kind TEXT NOT NULL CHECK(kind IN ('production', 'staging'))
```

Preview environments and sandbox-scoped environments both need this widened. Forward-only migration:

```sql
-- new kinds + ephemeral lifecycle
--   kind IN ('production','staging','preview','sandbox')
--   ephemeral_until TEXT NULL   -- non-null means reapable
```

Add `ephemeral_until` at the same time. Retrofitting an ephemerality concept onto environments after preview envs ship is far more disruptive.

### 14.2 Resource limits on application containers

`docker.RunContainer` currently sets only `PortBindings` and `RestartPolicy`. No memory limit, no CPU limit, no PIDs limit. One runaway process in one app takes the host — and with it the control plane, since HostForge runs on the same box.

This is a prerequisite for sandboxes and a latent production defect today. Land it in Phase 0.

### 14.3 Image and build-cache garbage collection

Every deploy produces an image. Sandboxes and preview environments multiply the rate. On a small VPS the disk fills in weeks, and there is currently no image reaping — `DatabaseMinFreeDiskBytes` guards database operations but nothing prunes.

The Docker GC reconciler (§5, Phase 5) must sweep:

- images not referenced by any `SUCCESS` deployment that is active or within the retention window,
- BuildKit cache above a configured ceiling,
- worktrees under `WorktreesDir()` for deleted services,
- orphaned containers by label (already planned).

Promote this from Phase 5 to Phase 2. It becomes load-bearing the moment sandboxes exist.

### 14.4 Hardening parity for application containers

Apply `CapDrop: ALL` and a tmpfs `/tmp` to app containers, matching the database profile. `ReadonlyRootfs` is not safe as a blanket default for arbitrary application images; make it opt-in per service, default off, and default *on* for sandboxes and jobs.

---

## 15. Configuration ownership

**Decided.** The control plane owns configuration. `hostforge.toml` is optional, read only for preview environments, and must never be a prerequisite for anything.

### 15.1 Ownership

| | Source of truth | Edited in |
| --- | --- | --- |
| Production and staging config | SQLite | The UI, full CRUD |
| Preview environment config | `hostforge.toml` at the PR commit, falling back to the parent environment | Not edited — ephemeral |
| Secrets, at every tier | SQLite, sealed with `envcrypt` | The UI, never a file |

There is no precedence to resolve, because the two sources never own the same environment. No `source` column, no provenance tracking, no provenance badges, no read-only panels. The UI is full CRUD everywhere a human edits anything.

### 15.2 Why previews are the exception

A preview environment is built from a pull request, so its config must be able to differ from production's — and the only place that difference can be expressed is a file versioned on the PR branch.

```
main    hostforge.toml: web                        → production
pr-42   hostforge.toml: web + worker + REDIS_URL   → preview has the worker
```

A control-plane-only model cannot express "this PR adds a service," because the database has no branches. Copying the parent environment's config produces a preview that is missing exactly the things the PR introduced — and PRs that change configuration are the ones most worth previewing.

The file lives in the **user's application repository**, alongside `package.json`. HostForge reads it immediately after clone, at the same point it already inspects the repository for a `Dockerfile`. HostForge never writes it and never stores a copy.

### 15.3 Behaviour when the file is absent

The default, and fully supported:

- Production and staging are unaffected in every way.
- Previews inherit the parent environment's services, ports, commands, and non-secret variables. Secrets come from the control plane as always.
- The preview is correct unless the PR itself changed configuration, in which case it is missing those additions.

Nothing fails. Nothing is blocked. This is the same behaviour every UI-first PaaS provides today.

### 15.4 UX constraints — binding

The file must not introduce friction for users who do not want it.

1. **Never block a deploy** on a missing, malformed, or partial `hostforge.toml`. A parse failure logs a warning, falls back to inherited config, and continues.
2. **No empty states, no onboarding step, no setup checklist item.** A user who never learns the file exists must have a complete product.
3. **Surface it only at the moment of relevance.** When a preview is built by inheritance and the PR's diff suggests configuration changed, show one inline notice on that preview:

   > Preview built from staging config. This PR may need config changes — add a `hostforge.toml` so previews match your branch. **[Generate one]**

4. **Always generate, never hand-author.** "Generate one" serialises the service's current control-plane configuration into a ready-to-commit file. The user copies it into their repo. Writing one from scratch is never the expected path.
5. **Never write to the user's repository.** No `contents: write` scope, no bot commits, no branch selection problem, no deploy loops triggered by HostForge's own commits.

### 15.5 How the file is consumed

Three distinct read paths. They must not be merged.

| When | Behaviour |
| --- | --- |
| **Service creation** | The file **prefills the UI form**. The user may override any field before saving. A one-time import; the control plane owns the value afterwards |
| **Later deploys, production and staging** | Compare the file against stored config. On divergence, surface a notice with a one-click apply. **Never auto-apply** |
| **Preview environments** | Read directly from the file at that commit. No database lookup, no prompt |

Prefill is deliberately not precedence. Because the form is populated before the user types, their input naturally wins, so there is no rule to resolve and nothing to track.

Drift notice shape:

> `hostforge.toml` sets health check path to `/healthz`; this service uses `/health`. **[Apply]**

Without this, a user who edits their file months after creating the service sees nothing happen and reasonably concludes the feature is broken.

### 15.6 Never persist a guessed default

When a user leaves an optional field blank, **store empty**. Empty means "use the platform default", resolved at deploy time. Do not write a default value into the row on the user's behalf.

The codebase already carries the cost of violating this. `DeployJob.healthConfig` contains:

```go
if runtime == "auto" && servicePath == "/health" && stackKind == "node_next" {
    copy.HealthPath = "/"
}
```

Early v2 auto-stored `/health` as a health check default. Next.js applications do not serve that route, so those deployments failed health checks, and the remedy was a permanent special case in the deploy path. It can never be removed, because a stored `/health` is indistinguishable from a value the user deliberately chose.

Empty-means-default would have made this a one-line change to a constant. Persisted guesses become permanent compatibility obligations.

### 15.7 Configuration is already partly derived from the repository

`hostforge.toml` is the smallest layer of a model that mostly already exists. Critically, **it must not cover build configuration**, because Railpack already owns a repository file for that.

| Layer | Source | Owns | Branch-aware |
| --- | --- | --- | --- |
| **1 — detection** | Railpack plan, generated every deploy | runtime, install/build/start commands, language versions, stack | **yes, already** |
| **2 — `railpack.json`** | user's repository, if present, read natively by Railpack | build packages, step commands, `deploy.startCommand` | **yes, already** |
| **3 — `hostforge.toml`** | user's repository, optional, read by HostForge | health check path, cron schedules, multiple services, non-secret env defaults, service dependency order, resource hints | yes |

This mirrors Railway's own separation: `railpack.json` is build configuration, `railway.json` is platform configuration. HostForge takes the same line — **Railpack owns the build, HostForge owns the platform** — and never introduces a competing format for anything Railpack already reads.

#### What Railpack already provides

`internal/railpack.Planner.Prepare` invokes `railpack prepare --plan-out --info-out` and writes two files per build:

- **`railpack-plan.json`** — `Steps`, `Caches`, `Secrets`, and `Deploy.StartCmd`.
- **`railpack-info.json`** — detected providers, installed language versions, app metadata.

`StackFromInfoJSON` parses exactly one field from all of this — `detectedProviders`, used to select a UI icon. The resolved start command, language versions, and cache configuration are written to disk and discarded on every deploy.

#### Correction: Procfile does not give multiple services

Railpack detects a `Procfile` and uses it **only to select the container start command**, preferring `web`, then `worker`, then the first available process type. It does not run multiple process types, and Railpack's documentation marks Procfiles as deprecated in favour of `RAILPACK_START_CMD` or `railpack.json`.

Multi-service deployment from a repository is therefore **not** available for free. It is a genuine `hostforge.toml` responsibility.

#### Consequences

**The preview gap is narrower than it appears, but not empty.** Layers 1 and 2 already run against the PR branch, so a pull request that changes the start command, upgrades a runtime, or adjusts build steps produces a correct preview with no `hostforge.toml`. Absent the file, a preview misses new non-secret environment variables, cron changes, a changed health check path, and any new service.

**Generation is exact, not inferred.** The "Generate one" action in §15.4 serialises the last successful build's Railpack plan together with the service's current control-plane configuration. It describes what actually ran, rather than scaffolding from a template.

Supporting changes:

- **Persist the Railpack plan and info per deployment.** Cheap and independently useful: the UI can show what was detected ("Node 20, start `npm start`"), build failures become far easier to diagnose, and the generator has a real source. Currently regenerated and discarded every build.
- **Extract `Deploy.StartCmd` and the resolved language versions**, not just `detectedProviders`. The data is already on disk.
- **Honour `railpack.json` explicitly** in documentation and UI, so users are directed to the upstream file for build configuration rather than expecting `hostforge.toml` to cover it.

### 15.8 Documentation posture

Documented as an **optional advanced feature under preview environments**, not in quickstart, not in the getting-started path, and not implied to be best practice. The page explains what it fixes, shows the generated file, and states plainly that previews work without it.

### 15.9 Implementation note

Preview configuration resolution must be a distinct code path from environment configuration resolution, so it can source from either the file at a commit or the parent environment. This is a service-layer concern in Phase 8; it affects neither the schema nor the Phase 7 API shape.

---

## 16. Identity, roles, and tokens

### 16.1 Current state

A single shared `HOSTFORGE_API_TOKEN` is exchanged for a stateless HMAC session cookie. There are no users, no roles, and no revocation — the session nonce is generated and discarded, so logout is impossible short of rotating `SessionSecret`. `platform_events.actor` is hardcoded `"operator"`, making the activity feed decorative rather than an audit log.

The v2 migration doc planned an invite-only account, role, and GitHub login model. It never landed.

### 16.2 Design

The GitHub App is already a required dependency for source access, and every target user has a GitHub account. Use it for authentication: no passwords, no SMTP, no reset flow.

```mermaid
flowchart TD
    B["first run: bootstrap mode<br/>loopback-only, expiring"] --> C["operator configures GitHub App"]
    C --> F["first GitHub login → role = owner"]
    F --> X["bootstrap permanently disabled"]
    X --> H["humans: GitHub OAuth → sessions"]
    X --> M["machines: api_tokens (hashed)"]
```

Bootstrap mode already exists and is already loopback-restricted with an expiry. It becomes the path to creating the first owner rather than a permanent shared-token mode.

### 16.3 Schema

```sql
CREATE TABLE users (
  id             TEXT PRIMARY KEY,
  github_user_id INTEGER NOT NULL UNIQUE,
  github_login   TEXT NOT NULL,
  avatar_url     TEXT NOT NULL DEFAULT '',
  role           TEXT NOT NULL CHECK(role IN ('owner','admin','viewer')),
  disabled_at    TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,      -- referenced by the cookie
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  issued_at    TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  revoked_at   TEXT,
  last_seen_at TEXT NOT NULL,
  ip           TEXT NOT NULL DEFAULT '',
  user_agent   TEXT NOT NULL DEFAULT ''
);

CREATE TABLE api_tokens (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,        -- "CI", "laptop"
  token_hash    TEXT NOT NULL UNIQUE, -- SHA-256; plaintext shown once
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role          TEXT NOT NULL CHECK(role IN ('owner','admin','viewer')),
  last_used_at  TEXT,
  revoked_at    TEXT,
  created_at    TEXT NOT NULL
);
```

Sessions become **stateful**. The cookie carries `session_id.hmac(session_id)`; the HMAC prevents forgery, the row enables revocation. This single change delivers logout, sign-out-all-devices, and session listing in settings.

### 16.4 Roles

Exactly three. Resist a fourth, and resist a permission matrix — the audience is one to three people sharing a box.

| Role | Can |
| --- | --- |
| `owner` | Everything: user management, destructive deletes, billing-shaped settings, GitHub App config |
| `admin` | Deploy, rollback, manage services/databases/domains/sandboxes, read secrets |
| `viewer` | Read state, view logs and metrics. **Cannot read secret values** |

Enforcement is a middleware wrapper mirroring `requireManagementAuth`:

```go
mux.HandleFunc("/api/applications/",
    app.WithRequestContext(app.RequireRole(auth.RoleAdmin, h.handleApplications)))
```

### 16.5 API tokens

- Prefix `hf_` so leaked tokens are greppable in logs and scannable by secret scanners.
- Store SHA-256 only; display plaintext once at creation.
- Named, with `last_used_at` tracking and one-click revoke.
- Carry their own role, so a CI token can be `admin` while a monitoring token is `viewer`.

`HOSTFORGE_API_TOKEN` continues to work as a deprecated legacy path mapped to an implicit owner, so existing installs do not break on upgrade. Remove it one minor version later.

### 16.6 Audit

Add `actor_type` alongside the existing `actor` on `platform_events`, and populate `actor` with `user:<id>` or `token:<id>`. Every state-changing handler already records an event; this change alone converts the activity feed into a genuine audit log at near-zero cost.

---

## 17. Control-plane durability

### 17.1 The gap

`hostforge.db` holds every application, service, domain, encrypted environment variable, database credential, and the GitHub App private key. User databases are backed up to S3 with real care. The control plane that knows how to restore any of it has one safety net: a single `.pre-application-model.bak` file copy from one historical migration.

Disk corruption, a failed migration, or a dead VPS is currently unrecoverable.

### 17.2 Design

```mermaid
flowchart LR
    OP["operation<br/>kind=control_plane_snapshot"] --> V["VACUUM INTO snapshot"]
    V --> C["compress + encrypt"]
    C --> D[("backup_destinations<br/>S3 / local")]
    K["envcrypt key"] -.->|"separate path,<br/>operator-held"| D
```

- `VACUUM INTO` produces a consistent snapshot under WAL without pausing writers. Do not copy the file directly.
- Runs as a scheduled operation on the existing queue, reusing `backup_destinations` and the AWS transfer manager already built for database backups.
- Retention mirrors the database backup policy model.

### 17.3 Migration safety

Replace the one-time backup with:

1. A snapshot before **every** migration run, not once ever.
2. Each migration wrapped in its own transaction — SQLite DDL is transactional, so a failed migration rolls back cleanly instead of leaving a half-applied schema.
3. Migration version recorded in the same transaction as the DDL.

### 17.4 Two things that make or break this

**The encryption key must be backed up on a separate path.** A snapshot containing encrypted secrets plus a lost `HOSTFORGE_ENV_ENCRYPTION_KEY` is an unopenable blob. The key is operator-held and must never be written into the same destination as the snapshot.

**Restore must be an executed script, not a documented procedure.** Add `scripts/control-plane-restore.sh` and exercise it in the VPS acceptance suite. An untested restore path is equivalent to no backup.

---

## 18. Observability write path

### 18.1 The problem

Every authenticated request synchronously inserts a row into `http_requests` via `obs.RecordHTTPRequest`. Add deploy-step records, service metric samples, and lease renewals every 30s per worker — all serialised through `writeDB` at `MaxOpenConns(1)`. The read/write split in §7.1 helps readers and does nothing for this.

A metrics insert must never be able to delay a deploy.

### 18.2 Design

`internal/obs` gains a buffered writer:

- Bounded channel, capacity ~4096.
- One goroutine, flushing on a 500ms tick or at 200 buffered records, whichever first.
- One transaction per flush.
- Drop-and-count on overflow, exposed as a counter. Observability is best-effort by definition and already documented as such in `obs/context.go`.
- Flushed on graceful shutdown (§20.1).

`RecordHTTPRequest` and `RecordDeployStep` keep their existing signatures, so no call site changes.

### 18.3 Sampling and retention

- Retain 100% of 4xx, 5xx, and requests above a latency threshold; sample the remainder at ~10%.
- Expire `http_requests` and `service_metric_samples` on a retention window in the GC reconciler. Nothing prunes either table today.

---

## 19. Caddy failure isolation

### 19.1 The problem

The generated config is one file validated as a unit. A single malformed custom domain causes `caddy validate` to fail, which blocks the reload — so **every** application stops receiving routing updates. The reconciler design in §6 retries, which retries the same deterministic failure indefinitely.

### 19.2 Separate the two failure modes

Config-invalid and ACME-failing are different problems and only the first should block a reload.

| Failure | Meaning | Handling |
| --- | --- | --- |
| Config invalid | Malformed hostname, conflicting site block | Quarantine the domain, publish the rest |
| ACME failure | DNS not pointed, rate limit, port 80 blocked | Config is valid; domain stays `unpublished`, cert poller retries |

### 19.3 Design

1. **Validate at add time.** When a custom domain is created, render a minimal single-site config and validate it in isolation. Typos are rejected by the user who made them, synchronously, with a useful message.
2. **Quarantine on fleet failure.** If a full render still fails validation, mark the most-recently-changed domain `invalid`, store the validator output on the row, exclude it, and re-render. Publish everything else.
3. **Surface it.** `invalid` is a distinct domain state from `unpublished`, with the validator error shown in the UI.

Domain state becomes `published | unpublished | invalid`, tracked independently of the existing `ssl_status`.

---

## 20. Runtime lifecycle

### 20.1 Graceful shutdown

There is no `signal.Notify` and no `Shutdown()` anywhere in the codebase. SIGTERM hard-kills in-flight deploys, WebSocket streams, and workers mid-operation.

Required order:

```
signal.NotifyContext(SIGINT, SIGTERM)
  1. stop accepting new HTTP        httpServer.Shutdown(deadlineCtx)
  2. workers stop claiming new operations
  3. drain in-flight operations, bounded deadline
  4. past deadline: explicitly release leases
       (recovery is immediate instead of waiting for expiry)
  5. flush the observability buffer (§18.2)
  6. final Caddy reconcile if dirty
  7. close writeDB, then readDB
```

Set systemd `TimeoutStopSec` above the drain deadline, or systemd SIGKILLs through the whole sequence.

### 20.2 Operation priority

Add to the schema in §4:

```sql
priority INTEGER NOT NULL DEFAULT 100
```

Claim ordering becomes `ORDER BY priority DESC, created_at ASC`.

| Priority | Kind |
| --- | --- |
| 200 | Interactive deploy, sandbox start |
| 150 | Webhook deploy |
| 100 | Database operations |
| 50 | Scheduled backups, cron jobs |
| 10 | GC, retention, snapshots |

Reserve one worker slot for `priority >= 150` so a backlog of bulk work cannot starve an operator clicking Deploy.

### 20.3 Testability

Service functions currently take the concrete `*repository.Store`, and Docker access is via package-level `docker.NewClient`. Neither is substitutable, so no worker can be tested without a real SQLite file and a real Docker daemon. There is no end-to-end deploy test; the VPS acceptance scripts are manual.

- Declare narrow interfaces in the **consumer** package, Go-style. `workers` defines the store subset it needs; `repository` does not export a god interface.
- Put container operations behind a `ContainerRuntime` interface with a fake implementation.
- Harness: real SQLite in a temp file, fake runtime. Assert the properties that matter — crash requeues the operation, `lock_key` serialises, cancellation lands at a step boundary, a failed Caddy reload leaves the deployment `SUCCESS`.
- Keep one real-Docker smoke test behind a build tag.

This is the highest-risk gap for the migration itself. Without it, the restructure ships largely unverified.

### 20.4 Required encryption key with a canary

`HOSTFORGE_ENV_ENCRYPTION_KEY` is currently optional. When unset, `envSealer` is nil and the database workers silently disable themselves after one boot warning. The operator sees databases that never provision and no clear cause.

- Make it required. Fail at startup.
- Generate it in `install.sh` and print it once with a save-this warning.
- Write an encrypted **canary row** at first boot and verify it decrypts on every start. If the key is regenerated or swapped, the server refuses to start rather than silently failing to decrypt every secret it owns.
- Add a `previous key` slot so rotation is possible at all. Today it is not.

---

## 21. API contract as a deliverable

The web UI is scheduled for a full rebuild after this restructure — deleted and rewritten rather than refactored. That makes the HTTP contract a **design input to the backend work**, not documentation written afterwards.

### 21.1 Why the current surface would poison a rewrite

Routes accreted per feature rather than per resource. The database gateway feature alone occupies four top-level route prefixes:

```
/api/database-gateways/
/api/database-gateway-operations/
/api/database-external-connections/
/api/database-services/
```

Handlers dispatch on `r.Method` inside manually parsed path segments, response shapes are assembled ad hoc as `map[string]any`, and each feature invented its own progress-polling convention — `database-external-access.tsx` polls at 1500ms, `deployment-screens.tsx` at 2000ms, both hand-rolled.

A rewritten frontend built against that surface inherits every one of those decisions.

### 21.2 Standardise before the rewrite

**One asynchronous convention.** The operations queue makes every mutating action asynchronous. Every such endpoint returns the same envelope:

```json
{ "operation_id": "...", "resource_id": "...", "status": "queued" }
```

and progress is observed through one place — `GET /api/operations/{id}` and a single `WS /api/operations/{id}/stream` — not a bespoke poller per feature.

**One error envelope.** `{ "error": { "code": "...", "message": "...", "request_id": "..." } }`. The `code` vocabulary already exists in `internal/services/coded_error.go`; make it the contract.

**One pagination convention.** Cursor-based, as `ListServiceDeploymentsFiltered` already does. Apply it everywhere.

**Typed response structs, not `map[string]any`.** This is what makes generation possible.

### 21.3 Rules for the frontend rebuild

Binding on whoever builds the new UI.

1. **Optional fields submit empty, not a default.** Form code must not helpfully fill in a plausible value. Empty means "resolve at deploy time" (§15.6). Persisting a guess destroys the difference between "did not choose" and "chose this", and becomes a permanent compatibility obligation — see the `node_next` health-check case.
2. **One progress mechanism.** Every mutating action returns `operation_id`; progress is read from `GET /api/operations/{id}` or its WebSocket stream. No per-feature pollers, no bespoke intervals.
3. **Render `code`, not `message`, for branching.** Error copy may change; the code vocabulary from `internal/services/coded_error.go` is the contract.
4. **No secret values for `viewer` role.** The API omits them; the UI must not assume presence.
5. **Full CRUD everywhere a human edits.** No read-only config panels, no provenance badges (§15.1).

### 21.4 The deliverable

An OpenAPI 3.1 document, with `cmd/server/api_contract_test.go` extended to verify the implementation against it so the spec cannot drift. From that, generate the TypeScript client the new frontend consumes.

The frontend rebuild then starts from a typed client and a machine-readable contract instead of from reverse-engineering handlers — which is the difference between a rewrite that takes a week and one that takes a month.

---

## 22. Domains and certificate strategy

### 22.1 The constraint

Let's Encrypt allows **50 new certificates per registered domain per week**, refilling at roughly one per 202 minutes. "Registered domain" means eTLD+1 as defined by the Public Suffix List, so every subdomain shares one bucket and nesting deeper does not create a new one. Renewals are exempt; only new certificates count.

Today `RenderConfigWithCertificateDomains` emits one site block per hostname, so Caddy issues one certificate per hostname over HTTP-01. That is correct while hostnames are few and long-lived. It breaks once preview environments and sandboxes (§12, §13.1) create a new hostname per pull request or per session.

The fix is not a single mechanism. It is a **tiered model** where the zero-configuration default works out of the box and DNS-01 is an optional upgrade, never a prerequisite.

### 22.2 The tiers

| Tier | Operator setup | Hostname shape | Issuance | Ephemeral capacity |
| --- | --- | --- | --- | --- |
| **0 — default** | none | `web-myapp.198-51-100-7.sslip.io` | HTTP-01 | Slot pool |
| **1 — platform domain** | wildcard `A` record | `web-myapp.apps.example.com` | HTTP-01 | Slot pool |
| **2 — platform domain + DNS token** | `A` record + DNS API token | `pr-42-web-myapp.apps.example.com` | One wildcard, DNS-01 | Unlimited |
| **custom domains** | user points their own DNS | `myapp.com`, `staging.myapp.com` | HTTP-01, user's own rate-limit bucket | n/a |

Custom domains are available at every tier and are independent of the platform domain.

### 22.3 Tier 0 — sslip.io by default

`sslip.io` is a public DNS service that resolves any hostname containing an embedded IP to that IP. It supports **dash notation with arbitrary label prefixes**, so `web-myapp-198-51-100-7.sslip.io` resolves to `198.51.100.7`.

**Correction, 2026-12-29:** HostForge puts a dot before the address: `web-myapp.198-51-100-7.sslip.io`. sslip.io uses the first address it finds, so with a dash an application named `2` gives `web-2-198-51-100-7.sslip.io`, which resolves to `2.198.51.100`: somebody else's server.

This is the same default Dokploy ships, and it is the right one:

- **Zero configuration.** A fresh install is reachable over HTTPS immediately, with no domain purchase and no DNS records.
- **Real hostname routing.** No public port allocator, no per-port Caddy site blocks, no IP certificates. Containers keep their loopback-only binding and Caddy remains the single ingress. The architecture is identical to tier 1 — only the hostname suffix differs.
- **Standard HTTP-01.** Stock Caddy, no plugins.

#### Risks and required mitigations

**Shared rate-limit bucket.** `sslip.io` is not on the Public Suffix List, so every user of the service worldwide shares one Let's Encrypt bucket. Let's Encrypt has raised it to 250,000 per week; it has still been exhausted in practice (February 2026).

Mitigations, both mandatory:

1. **Stable hostnames.** A service's hostname is derived from service and application identity, never from deployment identity, so redeploying reuses the existing certificate. Ephemeral environments use the slot pool (§22.6), not per-PR hostnames. Total certificates scale with services and slots, not with deployments.
2. **Graceful failure.** If issuance fails, serve the app over HTTP with an explicit reason surfaced in the UI ("certificate issuance rate-limited upstream; retrying"). Never present an unreachable app with no explanation.

**Resolution dependency.** sslip.io is a dependency for DNS resolution, not only for certificates. If its nameservers are unavailable, hostnames stop resolving and apps become unreachable even with valid certificates. Document this plainly, and present "set a platform domain" as the upgrade that removes the dependency.

**Cookie scope.** Because sslip.io is not on the PSL, an application can set a cookie scoped to `.sslip.io`, readable by any other sslip.io host. Negligible for an operator running their own applications; non-zero when previewing pull-request code from outside contributors. A further reason tier 0 is the default rather than the recommendation.

### 22.4 Tier 1 — platform domain, HTTP-01

The operator sets `HOSTFORGE_PLATFORM_DOMAIN_BASE` and a wildcard `A` record. Hostnames become `web-myapp.apps.example.com`. Issuance is unchanged from tier 0; only the suffix differs, and the rate-limit bucket is now the operator's own 50 per week rather than a shared pool.

Ephemeral environments use the slot pool, so the weekly budget is consumed once at pool creation and never again.

### 22.5 Tier 2 — wildcard via DNS-01, issued by HostForge

Optional. Buys unbounded concurrent ephemeral environments and readable hostnames (`pr-42-web-myapp`) instead of pooled slots.

A wildcard certificate requires the **DNS-01** challenge: proving control of the zone by publishing a TXT record at `_acme-challenge.<zone>`. HTTP-01 cannot prove control of "every possible subdomain".

**Caddy does not ship DNS provider modules.** They are compile-time plugins, so DNS-01 in Caddy requires a custom binary built with `xcaddy` — a maintenance burden pushed onto every self-hoster, and unacceptable for a product whose premise is "runs on any server".

**Decision: HostForge obtains the certificate; Caddy only serves it.**

```
HostForge  ──1── request *.apps.example.com from Let's Encrypt
           ──2── LE returns a challenge token
           ──3── HostForge calls the DNS provider API, writes the TXT record
           ──4── LE validates, issues the certificate
           ──5── HostForge writes wildcard.crt / wildcard.key to disk
           ──6── caddy reconciler renders config referencing those files
           ──7── caddy reload
```

```caddy
*.apps.example.com {
    tls /var/lib/hostforge/tls/wildcard.crt /var/lib/hostforge/tls/wildcard.key
    reverse_proxy 127.0.0.1:{port}
}
```

- Implemented with `lego` or CertMagic as a Go library (~150 DNS providers). Caddy stays stock.
- The DNS API token is scoped to the platform zone only (`Zone:DNS:Edit` on Cloudflare) and stored encrypted with the existing `envcrypt` sealer.
- Renewal is a `kind = tls_renew` operation on the queue, notifying the Caddy reconciler on rotation.
- **The pattern already exists, inverted.** `internal/services/database_gateway_tls.go` reads Caddy-issued material off disk and syncs it into the PgBouncer TLS directory. This is the same plumbing running the other way.

An operator whose DNS provider is unsupported by `lego` can move nameservers to a free Cloudflare account while keeping their registrar. That costs nothing.

### 22.6 Slot pool for ephemeral environments (tiers 0 and 1)

Without a wildcard, hostnames must be a finite set:

```
preview-01 … preview-20      assigned on PR open, released on PR close
sandbox-01 … sandbox-10      assigned on sandbox start, released on reap
```

- ~30 certificates issued once; renewals are free. A thousand pull requests over a year still costs 30.
- The pool size doubles as the concurrency cap for ephemeral environments, which a small VPS needs regardless. The resource limit and the certificate limit are the same knob.
- **Slot release must clear state.** A slot is a reused origin, so a stale cookie or `localStorage` entry can survive into the next occupant. Clear the slot's Caddy state on release and document the reuse.
- The real hostname is posted to the pull request or shown in the UI, so the opaque name is not a practical problem.

At tier 2 the pool is bypassed and hostnames are derived from the PR or sandbox identity.

### 22.7 Custom domains

Available at every tier and unchanged by this section. The `domains` table is already scoped to `(application_id, environment_id, service_id)`, so an operator can attach `myapp.com` to production and `staging.myapp.com` to staging on the same service today.

Custom domains always use per-host HTTP-01 through Caddy. DNS-01 is not available for them and should not be: it would require HostForge to hold API credentials for domains it does not own.

Nesting previews under a custom domain (`pr-42.myapp.com`) is the one place per-project subdomains make sense, because the certificates draw on the *user's* rate-limit bucket rather than the platform's.

### 22.8 Rejected alternatives

**Path-prefix routing** (`apps.example.com/_p/pr-42/`). One certificate, unlimited environments, and disqualified three times over:

1. **Root-relative URLs break.** An app emitting `/static/app.js` requests a path outside the prefix. The fix is a framework base path set at **build time**, which forfeits the launch-from-existing-image design that makes sandboxes cheap (§12.2).
2. **No origin isolation.** All environments share one origin, so cookies, `localStorage`, `sessionStorage`, IndexedDB, and service workers are shared. One preview can read another's session cookie — a security defect for a product where developers test authentication flows.
3. **Redirects and OAuth escape the prefix.** `Location: /login` leaves the environment; providers cannot register a wildcard callback path.

Retain only as an opt-in escape hatch for apps that declare a base path.

**Per-project nested subdomains** (`pr-42.myapp.apps.example.com`). Does not help: the rate limit is per eTLD+1, so nesting shares the same bucket. A per-project wildcard would work but requires DNS-01 anyway — at which point one flat wildcard achieves the same result with one certificate and no per-project work. Nesting also lets a parent-scoped cookie leak downward, which flat composite labels avoid.

**A static TXT record set during onboarding.** Cannot work. Let's Encrypt generates a fresh challenge value per order, so a fixed record is valid for exactly one issuance and dead at the next renewal (~60 days).

**CNAME delegation to acme-dns.** Solves rotation but not setup burden. Public acme-dns adds a third-party dependency for renewal; self-hosted acme-dns requires port 53 plus `NS` records at the registrar, which is harder than pasting an API token.

**Purchased wildcard certificate.** Rejected on cost. The product premise is cheap; requiring a $50–100/year certificate for unsupported DNS providers contradicts it. Moving nameservers to free Cloudflare is the zero-cost path.

### 22.9 Public Suffix List (future)

If a single HostForge instance ever hosts applications belonging to more than one person, the platform domain should be submitted to the Public Suffix List. Without it, an application can set a cookie scoped to the parent domain that every other application beneath it can read. Vercel does this for `vercel.app` for exactly this reason.

Not required for the current single-operator model, and PSL submissions take months to propagate through browsers — so it is worth starting early if multi-user is ever considered, and worth ignoring entirely otherwise.

### 22.10 Sequencing

Tier 0 must work in Phase 3, since it is the default and the Caddy reconciler renders it. The slot pool is required before §13.1 preview environments. Tier 2 is independent and can land any time after Phase 3.

---

## 23. Licensing

The repository is public and positioned as open source but contains no `LICENSE` file. Under default copyright that means all rights reserved: no one may legally use, fork, modify, or contribute to it.

**Decision: Apache-2.0.**

- Requires attribution — preservation of the license text, copyright notice, and `NOTICE` file.
- Permits commercial use, including third parties running a hosted version. This is explicitly acceptable.
- Grants patent rights from contributors, which MIT and BSD do not. Worth having once outside contributors appear.
- Standard for Go infrastructure projects, so contributors and downstream users already understand its terms.

Actions:

1. Add `LICENSE` (Apache-2.0) and a `NOTICE` file naming the project and copyright holder.
2. Add a license section to `README.md`.
3. Add `CONTRIBUTING.md` stating that contributions are accepted under Apache-2.0.

### 23.1 Module path

`go.mod` declares `module github.com/hostforge/hostforge`; the repository is `github.com/furious-fury/HostForge`. `go install github.com/furious-fury/HostForge/cmd/server@latest` therefore fails, and `go get` cannot resolve the module.

Resolve in Phase 0, while the blast radius is small — either move the repository under a `hostforge` organisation, or change the module path to match the current location. Deferring this gets more expensive with every external reference.

---

## 24. Versioning and releases

Adopted from this point forward. Any agent or contributor working on the rebuild should treat this section as binding.

### 24.1 Scheme

**Semantic versioning**, with pre-1.0 semantics stated explicitly:

- `0.MINOR.PATCH` until 1.0. A **minor** bump may contain breaking changes; a **patch** bump never does. Say so in the README so operators calibrate upgrade risk correctly.
- Reaching 1.0 requires: the restructure complete through Phase 7, a tested control-plane restore path (§17.4), and a stable public API contract (§21).

### 24.2 Tags are the source of truth

`internal/version/VERSION` already exists, is embedded via `go:embed`, and is read by `web/vite.config.ts` at build time. `Commit` and `BuildTime` are already wired for `-ldflags`.

Formalise it:

- Git tag `vX.Y.Z` is authoritative.
- CI **fails the release** if `VERSION` does not match the tag. The file exists for embedding, not as a second source of truth.
- Build with `-ldflags "-X .../version.Commit=$(git rev-parse --short HEAD) -X .../version.BuildTime=$(date -u +%FT%TZ)"`.

### 24.3 Release artifacts

Each tag produces a GitHub Release containing:

- `linux/amd64` and `linux/arm64` server binaries (arm64 matters — cheap VPS providers sell it).
- SHA-256 checksums.
- Generated OpenAPI document (§21.3).
- Changelog section.

### 24.4 Upgrade safety

The control plane is now version-aware in three places:

1. **`GET /api/version`** returns version, commit, build time, and applied schema version. Unauthenticated or session-authenticated; it leaks nothing sensitive and makes support tractable.
2. **Downgrade protection.** On boot, compare the applied schema version against the maximum migration the binary carries. If the database is *newer* than the binary, refuse to start with a clear message. Silently running an old binary against a new schema is a corruption path.
3. **Pre-migration snapshot** (§17.3) already covers rollback of data. Pair it with retaining the previous binary at `/usr/local/bin/hostforge.prev` so an operator can revert both halves.

### 24.5 Pinned installation

`scripts/install.sh` currently tracks whatever is current. It should:

- Accept `HOSTFORGE_VERSION=vX.Y.Z`, defaulting to the latest release.
- Verify the downloaded checksum before install.
- Record the installed version so `hostforge --version` and the UI agree.

### 24.6 Changelog

Maintain `CHANGELOG.md` in Keep a Changelog format. For self-hosted software the changelog is the upgrade decision document; without it, operators either upgrade blindly or never upgrade at all.

### 24.7 Documentation and marketing accuracy

Nixpacks has been fully removed from the code: zero references in any Go file, no `internal/nixpacks` package, and `builder.Kind` admits only `railpack` and `dockerfile`. `runServer` calls `ValidateRailpackReadiness` and exits with code 2 on failure, so Railpack is **mandatory**, not feature-gated.

The surrounding material still describes the retired pipeline:

| Location | Says | Reality |
| --- | --- | --- |
| GitHub repository description | "builds with Nixpacks" | Railpack only |
| `site/index.html` (3 meta tags) | "Git → Nixpacks → Docker" | Railpack only |
| `site/scripts/build-llms.ts` | same string, feeds `llms.txt` | Railpack only |
| `README.md` | "Railpack/BuildKit is feature-gated pending validation" | Required at startup |
| `docs/v2-migration-baseline.md` | `internal/nixpacks` as current | Deleted in December 2026. It is in the Git history |

Fix all of these in Phase 0. The first two are the first thing anyone evaluating the project reads, and the third actively misinforms AI crawlers.

**Add a CI guard.** A test that greps documentation and site copy for retired terms (`nixpacks`, `cmd/cli`, and future removals) and fails the build. Documentation drift is the same failure mode that left `internal/workers/doc.go` describing a deploy queue that was never built; make it fail loudly rather than age quietly.

### 24.8 Legacy CLI removal

`cmd/cli` remains (164 lines) despite the README stating it is scheduled for removal and warning against building on it. Delete it in Phase 0 rather than carrying it through eight phases of restructuring. Note the removal in the changelog under the first tagged release.
