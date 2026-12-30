# HostForge

HostForge turns one Linux server into a place for your apps and databases. Connect a GitHub repository, and HostForge builds it, runs it, and gives it an address with HTTPS.

- **Deploy on push**, with live build logs, and rollback to an earlier version.
- **No downtime.** The old version keeps running until the new one passes its health check.
- **Addresses with HTTPS.** A free one for each app, or your own domain.
- **Docker Compose.** An app with several parts runs from the Compose file in its repository.
- **Storage for apps.** Uploads and SQLite files stay after a deploy.
- **Databases.** PostgreSQL, MySQL, MariaDB, MongoDB, Redis and Valkey, with encrypted backups to Cloudflare R2 or other S3 storage.
- **Production and staging** for each project, encrypted variables, metrics, and a list of everything that changed.
- **Messages in Slack, Discord, Telegram or by email** when a deploy, an app or a backup fails.
- **Automatic cleanup** of old images, logs and build cache, so the disk does not fill up.

A deployment takes this path: **GitHub App -> Railpack/BuildKit -> Docker -> Caddy**.

## Install

On a fresh Ubuntu 24.04 server:

```bash
curl -fsSL https://raw.githubusercontent.com/furious-fury/HostForge/main/scripts/bootstrap-ubuntu.sh | sudo bash
```

At the end it prints the address of the dashboard and a password. Update later with `sudo hostforge update`.

## Read more

- [Changelog](./CHANGELOG.md)
- [Roadmap](./docs/roadmap.md)
- [Local development](./docs/development.md)
- [Management API v2](./docs/api-v2.md)
- [Operator guide](./docs/operator-guide.md)
- [Railpack/BuildKit decision](./docs/adr-0001-railpack-buildkit.md)

## Repository layout

| Path | Purpose |
| --- | --- |
| `cmd/server` | Authenticated API, UI serving, webhooks, logs, and workers |
| `web` | React/TanStack Query management UI |
| `internal` | SQLite, deployments, databases, backups, Docker, Caddy, GitHub App, and observability |
| `scripts` | Installer, update, uninstall, and end-to-end tests |
| `site` | Public landing and operator documentation |

## Verification

```bash
go test ./...
npm --prefix web test
npm --prefix web run lint
npm --prefix web run build
npm --prefix site run build
```

## License

Apache-2.0. See [LICENSE](./LICENSE) and [NOTICE](./NOTICE). Commercial
use, including running a hosted version of HostForge for others, is
explicitly permitted. See [CONTRIBUTING.md](./CONTRIBUTING.md) for how
contributions are licensed.
