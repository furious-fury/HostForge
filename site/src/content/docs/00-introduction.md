---
title: Introduction
description: What HostForge is, and what projects, services, deployments and domains are.
slug: introduction
group: Getting Started
order: 1
---

HostForge is a private, self-hosted platform for one Linux server: **GitHub App -> Railpack/BuildKit -> Docker -> Caddy**. You use it in the browser, or through its API. It keeps its own data in one SQLite file.

## Resource model

- A **project** groups related services and has a production and a staging environment. The API and older settings call it an `application`.
- A **service** is an app or a database. An app has a GitHub repository, plus its build, port and health settings.
- A **service-environment binding** selects the branch, automatic deployment behavior, desired runtime state, and active release.
- A **deployment** is an immutable build/run attempt for one service environment.
- A **domain** sends one hostname to an app in one environment.

## Repository surfaces

- **`hostforge-server`** (`cmd/server`) serves the REST API, browser UI, GitHub webhooks, live logs, metrics, and system diagnostics.
- **Web UI** (`web/`) is the dashboard: the setup, projects, databases, domains, deployments, backups, monitoring and settings.

Private repositories use GitHub App installation tokens only. PAT and SSH credential management are not supported.
