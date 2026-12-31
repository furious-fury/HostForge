# Local development

The product surface is `cmd/server` plus the browser UI. There is no separate operator CLI.

## Prerequisites

- Go 1.27.5 or newer. An older `go` command downloads the right version by itself.
- Git, Docker Engine, `buildctl`, and a running BuildKit daemon
- Node.js/npm for `web/` and `site/`

Copy `scripts/hostforge-server.env.example` to an untracked environment file. Configure management/session/webhook secrets and the required BuildKit settings.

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

### Domains and HTTPS in WSL

`scripts/dev-server-wsl.sh` starts the Go server in WSL. It routes apps through Caddy when Caddy is running and set up. Set it up once:

```bash
sudo apt install caddy
sudo install -d -m 2775 -o "$USER" -g caddy /etc/caddy/hostforge.d
install -m 0640 -g caddy /dev/null /etc/caddy/hostforge.d/hostforge.caddy
echo 'import /etc/caddy/hostforge.d/hostforge.caddy' | sudo tee /etc/caddy/Caddyfile
sudo systemctl restart caddy
```

The `2` in `2775` gives new files the `caddy` group. Without it, Caddy cannot read the routes and does not start.

Then every deployed app gets a free address, such as `http://web-shop.localhost`. Browsers send names that end in `.localhost` to your own computer. You can also add your own, such as `shop.localhost`. These addresses use HTTP, because no public service gives them a certificate.

The script turns this on with `HOSTFORGE_LOCAL_APP_ADDRESSES=true`. Do not set it on a server: nobody else can open these addresses.

## UI work

Read [design-system.md](design-system.md) and [ui-revamp-plan.md](ui-revamp-plan.md) before you create or change a screen.

You can connect GitHub at `http://localhost:5173/setup`. GitHub cannot reach your computer, so HostForge creates the GitHub App without a webhook: a push does not deploy, and you use the Deploy button.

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

This needs Linux x86_64 (WSL works), Go, and a Docker daemon your user can reach. It downloads its own pinned BuildKit and Caddy, and removes the containers, network, images and files it creates. CI runs it on every pull request.
