---
title: Quickstart
description: Deploy your first app, or run HostForge on your own computer.
slug: quickstart
group: Getting Started
order: 3
---

## First deployment

1. On a server, open the address that the installer printed and sign in with the password below it. While you develop, sign in with `HOSTFORGE_API_TOKEN`.
2. Follow the setup: choose an address for the dashboard, connect GitHub, and deploy your first app. The steps below do the same by hand.
3. Create a project. It gets a production and a staging environment.
4. Add an app: choose its repository and the branch for each environment, and check the build settings.
5. Deploy it and follow the live log.
6. Add variables and domains on the page of the app.

## Local development

1. Copy `scripts/hostforge-server.env.example` to an untracked environment file and set its required values.
2. Start Docker, BuildKit, and Caddy.
3. Install and verify the pinned Railpack helper.
4. Build or start the UI:

```bash
npm --prefix web install
npm --prefix web run dev
```

5. Start the server in another terminal:

```bash
go run ./cmd/server -data-dir ./.hostforge -listen 127.0.0.1:8080
```

Vite proxies `/api`, `/auth`, and `/hooks` to the Go server.
