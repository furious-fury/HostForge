---
title: Architecture
description: The parts of HostForge, what it stores, and the path of a deployment.
slug: architecture
group: Concepts
order: 10
---

```mermaid
flowchart LR
  UI[Browser UI] --> SRV[HostForge server]
  GH[GitHub App webhooks] --> SRV
  SRV --> DB[(SQLite)]
  SRV --> RP[Railpack planner]
  RP --> BK[BuildKit]
  BK --> DK[Docker]
  SRV --> DK
  SRV --> CAD[Caddy]
  CAD --> DK
```

## Persistence

SQLite stores projects, environments, services, service-environment bindings, deployments, containers, domains, encrypted environment variables, platform events, host samples, service metrics, and request/deployment observability.

## Deployment pipeline

1. Resolve the service, environment binding, repository, branch, exact requested commit, and encrypted variable scope.
2. Clone/update the repository and check out the immutable commit.
3. Build from the validated service root directory.
4. Run Railpack planning with service command overrides and redacted variable placeholders.
5. Build through the digest-pinned Railpack BuildKit frontend; values enter BuildKit through temporary `0600` secret files.
6. Start a candidate Docker container on a loopback host port and inject runtime variables.
7. Pass the configured HTTP health check.
8. Make the candidate the active release of the service in that environment. A background loop then switches Caddy to it.
9. Remove the old container only after Caddy has stopped routing to it.
