# HostForge

HostForge turns one Linux server into a place for your apps and databases. Connect a GitHub repository, and HostForge builds it, runs it, and gives it an address with HTTPS.

- **Deploy on push**, with live build logs, and rollback to an earlier version.
- **No downtime.** The old version keeps running until the new one passes its health check. An app that keeps files is offline for a moment, because two versions must not write to the same files.
- **Addresses with HTTPS.** A free one for each app, or your own domain.
- **Docker Compose.** An app with several parts runs from the Compose file in its repository.
- **Storage for apps.** Uploads and SQLite files stay after a deploy, and go into the same encrypted backups as databases.
- **Scheduled jobs.** Run a command of an app every night, or every five minutes, and read its output live.
- **Databases.** PostgreSQL, MySQL, MariaDB, MongoDB, Redis and Valkey, with encrypted backups to Cloudflare R2 or other S3 storage.
- **Production and staging** for each project, encrypted variables, metrics, and a list of everything that changed.
- **Messages in Slack, Discord, Telegram or by email** when a deploy, an app, a job or a backup fails.
- **Automatic cleanup** of old images, logs and build cache, so the disk does not fill up.

## How a deploy works

1. You push to GitHub.
2. HostForge builds an image with [BuildKit](https://github.com/moby/buildkit). The build type of the app decides how.
3. If the app has a command to run before each deploy, such as a database migration, it runs now. If it fails, the old version stays.
4. Docker runs the new version, and HostForge checks its health.
5. [Caddy](https://caddyserver.com) sends visitors to the new version, and the old one stops.

| Build type | What it does |
| --- | --- |
| **Automatic** | [Railpack](https://railpack.com) finds the language and the commands. If it does not know the project, HostForge uses your `Dockerfile`. |
| **Bun** | The same, for a JavaScript app that runs on Bun. |
| **Docker Compose** | Runs every part in your Compose file. A part with `build` uses its `Dockerfile`. |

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
