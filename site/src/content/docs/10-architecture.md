---
title: Architecture
description: The parts of HostForge, and what happens between a push and a live app.
slug: architecture
group: Concepts
order: 10
---

HostForge is one program with a web page, and it uses four other tools on the same server.

| Part | What it does |
|---|---|
| **HostForge** | The dashboard, the API, and all decisions |
| **Railpack** | Looks at your code and works out how to build it |
| **BuildKit** | Builds the image |
| **Docker** | Runs your apps and databases |
| **Caddy** | Receives visitors, handles HTTPS, and sends them to the right app |

## From a push to a live app

1. GitHub tells HostForge about the push.
2. HostForge gets the code. Railpack works out how to build it, in a closed container without access to the server. BuildKit builds the image.
3. Docker starts the new version beside the one that runs now.
4. When the new version is healthy, Caddy sends visitors to it.

[Deployments](/docs/deployments-and-cutover) has the details.

## Where things are

- HostForge keeps its data in one SQLite file, `/var/lib/hostforge/hostforge.db`. It holds your projects, settings, history, and variables.
- Variables, database passwords and keys are encrypted in it. The key is in `/etc/hostforge/hostforge.env`.
- Apps listen only inside the server. Visitors always come through Caddy.
- The data of each database, and each storage folder of an app, is in its own Docker volume.

## If HostForge stops

Your apps and databases keep running, and Caddy keeps sending visitors to them. You cannot deploy or change anything until HostForge runs again. After a reboot, everything starts by itself.
