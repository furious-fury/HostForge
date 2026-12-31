---
title: Docker Compose
description: Run an app with several parts, such as a website, a worker and Redis, from its Compose file.
slug: docker-compose
group: Concepts
order: 10.7
---

An app can have several parts: a website, a worker and a cache, for example. A `docker-compose.yml` in the repository says what they are, and HostForge runs them as one app.

## Add the app

1. Open your project and choose **Add service**, then **App**.
2. Choose the repository and the branch. In **Build type**, choose **Docker Compose**.
3. Read **What will run**. It lists each part, where it comes from, and the files it keeps.
4. Choose the part that gets the address, and check its port.
5. Add the variables that the file needs, then choose **Deploy**.

HostForge looks for `compose.yaml`, `compose.yml`, `docker-compose.yaml` and `docker-compose.yml`. You can also say where the file is:

- **Root folder:** the folder of the app, for a repository with more than one app.
- **Compose file:** the path of the file from the root folder, such as `deploy/compose.prod.yml`.

Paths inside the file start at the folder of the file, as in Docker.

This file works after you add the variable `CACHE_PASSWORD`:

```yaml
services:
  web:
    build: .
    ports: ["3000:3000"]
    environment:
      REDIS_URL: redis://default:${CACHE_PASSWORD}@cache:6379
    volumes: ["uploads:/app/uploads"]
    depends_on:
      cache: { condition: service_healthy }
  worker:
    build: .
    command: npm run worker
  cache:
    image: redis:7-alpine
    command: redis-server --requirepass ${CACHE_PASSWORD}
    healthcheck: { test: ["CMD", "redis-cli", "ping"], interval: 5s }
volumes:
  uploads:
```

A part with `build` needs a Dockerfile.

## Addresses

Only the part that you chose gets an address with HTTPS. The other parts open no port on the server, also when the file has `ports`. The parts reach each other by name, such as `cache:6379`.

**Give a database or a cache in the file a password.** All apps and databases on your server share one network, so another app on it could find the other parts.

The parts can also use your HostForge databases: copy the private address of the database into a variable.

## Variables

- `${NAME}` in the file takes its value from the **Variables** tab.
- A part that is built from your code gets all variables of the app.
- A part with a ready-made image gets only the ones that the file names. If it has an `env_file` that is not in the repository, such as `.env`, it gets the variables of the app.

## Files and databases

A **named volume** keeps its files after a deploy. Everything else is gone, also the data of a database without a volume.

- Production and staging each have their own files.
- With a volume, the app is offline for a moment during a deploy, because the old version stops before the new one starts.
- **HostForge does not back up these files, also not of a database.** For backups, add a [HostForge database](/docs/databases-and-backups) and take the database out of the Compose file.

## A deploy

HostForge builds and starts the parts in the order of `depends_on`, and waits for health checks. The new version goes live when the part with the address answers and all other parts keep running. If one part fails, the old version comes back with all its parts, and the log shows the last lines of the part that failed.

[Scheduled jobs](/docs/apps-and-variables#scheduled-jobs) do not work for these apps yet.

A part that does its work and ends, such as a migration, needs one of these. Otherwise HostForge starts it again.

- Another part waits for it with `condition: service_completed_successfully`.
- It has `restart: "no"`.

The page of the app shows each part and what it does now. The **Logs** tab shows all parts together, or the one you choose.

## What HostForge refuses

A Compose file can ask for the whole server. HostForge does not run such a file, and names each line to change.

| In the file | What to do |
|---|---|
| A folder of the server, such as `./data:/data` or `/var/run/docker.sock` | Use a named volume, or copy the files in your Dockerfile |
| `privileged`, `cap_add`, `devices`, `network_mode`, `pid` and others that give control of the server | Remove it |
| An image that starts with `hostforge/`, which is one that HostForge built for an app | Use `build` for your own code |
| More than one copy of a part | Use one |
| `include`, `secrets`, `configs` | Put it in the one file, and use variables for secrets |

HostForge ignores limits such as `mem_limit` in the file. The limits in [Settings](/docs/settings#general) count for each part.
