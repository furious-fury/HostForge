# Local development

The product surface is `cmd/server` plus the browser UI. There is no separate operator CLI.

## Prerequisites

- Go 1.25+
- Git, Docker Engine, Railpack, `buildctl`, and a running BuildKit daemon
- Node.js/npm for `web/` and `site/`

Copy `scripts/hostforge-server.env.example` to an untracked environment file. Configure management/session/webhook secrets and the required digest-pinned Railpack/BuildKit settings.

## Run

```bash
npm --prefix web install
npm --prefix web run dev
```

In another terminal:

```bash
go run ./cmd/server -data-dir ./.hostforge -listen 127.0.0.1:8080
```

Vite proxies `/api`, `/auth`, and `/hooks` to the Go server.

## UI work

Read [design-system.md](design-system.md) and [ui-revamp-plan.md](ui-revamp-plan.md) before you create or change a screen.

Open `http://localhost:5173/dev/parts` to see every shared part in every state. The page exists only in development.

## Verify

```bash
go test ./...
npm --prefix web test
npm --prefix web run lint
npm --prefix web run build
npm --prefix site run build
```

These checks use a fake Docker API. To run real deploys of a small fixture application, and check that a good version replaces the old one, a bad version does not, and a domain reaches the right version over HTTPS:

```bash
scripts/e2e-deploy.sh
```

This needs Linux x86_64 (WSL works), Go, and a Docker daemon your user can reach. It downloads its own pinned Railpack, BuildKit and Caddy, and removes the containers, network, images and files it creates. CI runs it on every pull request.
