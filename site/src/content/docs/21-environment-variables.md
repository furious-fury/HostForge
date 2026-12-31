---
title: Environment variables
description: The settings of HostForge itself, in /etc/hostforge/hostforge.env.
slug: environment-variables
group: Reference
order: 21
---

These settings are for **HostForge itself**. For the variables of your app, see [Apps and variables](/docs/apps-and-variables).

They are in `/etc/hostforge/hostforge.env`. The installer fills in the ones you need, so most people never open this file. After a change, restart HostForge:

```bash
sudo systemctl restart hostforge-server
```

The file [`hostforge-server.env.example`](https://github.com/furious-fury/HostForge/blob/main/scripts/hostforge-server.env.example) has the full list with comments.

## Required

The installer makes all four. HostForge does not start without them.

| Variable | Purpose |
|---|---|
| `HOSTFORGE_ENV_ENCRYPTION_KEY` | Encrypts your variables, passwords and backups. **Keep a copy somewhere else.** If you lose it, nobody can read them |
| `HOSTFORGE_API_TOKEN` | The admin secret, for scripts that call the API. It can do everything and has no end date. `sudo hostforge new-api-token` replaces it |
| `HOSTFORGE_SESSION_SECRET` | Signs the cookies of the dashboard |
| `HOSTFORGE_WEBHOOK_SECRET` | Checks messages from GitHub until the GitHub App has its own secret |

## First values

You change these in **Settings**. The file only gives the first value, and a saved value wins.

| Variable | Default |
|---|---|
| `HOSTFORGE_APP_CONTAINER_MEMORY_BYTES` | `536870912` (512 MB) for each app. `0` is no limit |
| `HOSTFORGE_APP_CONTAINER_CPU_MILLIS` | `1000` (one core) for each app. `0` is no limit |
| `HOSTFORGE_DEPLOY_CONCURRENCY` | `2` deploys at the same time, up to 8 |
| `HOSTFORGE_SESSION_TTL_MINUTES` | `720` (12 hours) until you sign in again |

## Disk and clean up

| Variable | Default |
|---|---|
| `HOSTFORGE_RAILPACK_MIN_FREE_DISK_BYTES` | 10 GB. A deploy does not start with less free space |
| `HOSTFORGE_DATABASE_MIN_FREE_DISK_BYTES` | 5 GB. The same for a new database, a backup and a restore |
| `HOSTFORGE_IMAGE_RETENTION_PER_BINDING` | `3` images kept for each app and environment |
| `HOSTFORGE_IMAGE_GC_INTERVAL_SECONDS` | `3600`. Seconds between two cleanups, rounded up to hours. `0` turns them off |

The last two are only the first values. After you save them in [Settings > Cleanup](/docs/settings#cleanup), the saved ones win.

## Copies of the HostForge database

| Variable | Default |
|---|---|
| `HOSTFORGE_CONTROL_PLANE_SNAPSHOT_INTERVAL_MINUTES` | `360`. `0` turns it off |
| `HOSTFORGE_CONTROL_PLANE_SNAPSHOT_RETENTION_DAYS` | `14` |

## Network

| Variable | Default |
|---|---|
| `HOSTFORGE_LISTEN` | The installer sets `127.0.0.1:8080`. Keep it on `127.0.0.1` |
| `HOSTFORGE_DNS_SERVER_IPV4` | The public IP address of the server, for DNS records and free addresses. Set it when HostForge has the wrong one |
| `HOSTFORGE_DNS_SERVER_IPV6` | The same for IPv6 |
| `HOSTFORGE_LOGIN_RATE_LIMIT_PER_MINUTE` | `20` tries to sign in for each IP address |
| `HOSTFORGE_WEBHOOK_RATE_LIMIT_PER_MINUTE` | `60` messages from GitHub for each IP address |

## Health check of a new version

The path is a setting of each app. These count for all apps.

| Variable | Default |
|---|---|
| `HOSTFORGE_HEALTH_RETRIES` | `10` tries |
| `HOSTFORGE_HEALTH_INTERVAL_MS` | `1000`, the pause between tries |
| `HOSTFORGE_HEALTH_TIMEOUT_MS` | `3000`, the longest wait for one answer |
| `HOSTFORGE_HEALTH_EXPECTED_MIN`, `HOSTFORGE_HEALTH_EXPECTED_MAX` | `200` and `399`, the answers that count as healthy |

An app that needs longer to start needs more tries.
