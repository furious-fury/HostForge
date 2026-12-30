---
title: Installation
description: Install HostForge on a new server, sign in, update it, and get back in when you are locked out.
slug: installation
group: Getting Started
order: 2
---

## Install

On a fresh Ubuntu 24.04 host, as root:

```bash
curl -fsSL https://raw.githubusercontent.com/furious-fury/HostForge/main/scripts/bootstrap-ubuntu.sh | sudo bash
```

This provisions Docker, BuildKit, Railpack, and Caddy, then installs the latest HostForge release: a checksum-verified prebuilt binary and UI. Nothing is compiled on your server, so it needs neither the Go nor the Node toolchain. It asks no questions. At the end it prints the address and a password. Keep the password, because HostForge cannot show it again. If you lose it, see [Locked out](#locked-out).

Pin a specific release instead of the latest:

```bash
curl -fsSL https://raw.githubusercontent.com/furious-fury/HostForge/main/scripts/bootstrap-ubuntu.sh | sudo HOSTFORGE_VERSION=v0.10.0 bash
```

## Prerequisites

The bootstrapper installs everything it needs. It expects:

- Ubuntu 24.04
- Root access
- Ports 80, 443, and 5432 free

## Locked out

If you lose your password and cannot use GitHub either, run this on the server:

```bash
sudo hostforge login
```

It prints a link that signs you in. The link works once, for 15 minutes, and signs out every other browser. Then set a new password in Settings > Access.

## Updating

The menu shows "Update available" when a newer release exists. Let running deploys finish, then run this on the server:

```bash
sudo hostforge update
```

It installs the newest release and restarts HostForge. Your apps keep running. Reload the dashboard when it is done.

## Installing from source

To run unreleased code — testing a branch, or developing against a real host — install from source instead. This mode clones the repository and builds on the server, so it also installs Go, Node.js, and git:

```bash
curl -fsSL https://raw.githubusercontent.com/furious-fury/HostForge/main/scripts/bootstrap-ubuntu.sh | sudo bash -s -- --from-source
```

To install into an existing checkout directly, `scripts/install.sh --with-systemd` builds from that tree, and `--download-release` installs a published build into it instead.

The installer places binaries under `/usr/local/bin` by default. The systemd option creates the `hostforge` user, `/var/lib/hostforge`, `/etc/hostforge/hostforge.env`, and `hostforge-server.service`.

## Required configuration

The one-line installer does all of this for you. For any other way to install, set the management/session/webhook secrets and writable data directory in the environment file. The active builder also requires:

```bash
HOSTFORGE_RAILPACK_ENABLED=true
HOSTFORGE_RAILPACK_BIN=/usr/local/bin/railpack
HOSTFORGE_RAILPACK_VERSION=v0.23.0
HOSTFORGE_RAILPACK_FRONTEND_IMAGE=ghcr.io/railwayapp/railpack-frontend@sha256:<digest>
HOSTFORGE_BUILDKIT_BIN=/usr/local/bin/buildctl
HOSTFORGE_BUILDKIT_ADDRESS=unix:///run/buildkit/buildkitd.sock
```

The frontend image must use an immutable digest. Configure Caddy's root file to import HostForge's generated route fragment, then start `hostforge-server`.
