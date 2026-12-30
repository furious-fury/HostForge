---
title: Installation
description: Install HostForge on a new server, sign in, update it, and get back in when you are locked out.
slug: installation
group: Getting started
order: 2
---

## Before you start

- A server with **Ubuntu 24.04** that has nothing else on it, and root access.
- Ports 80, 443 and 5432 free. The firewall of your provider must allow 80 and 443.
- More than 10 GB of free disk. HostForge does not start a deploy with less.

## Install

Run this on the server:

```bash
curl -fsSL https://raw.githubusercontent.com/furious-fury/HostForge/main/scripts/bootstrap-ubuntu.sh | sudo bash
```

It installs Docker, BuildKit, Railpack, Caddy and the newest HostForge, and asks no questions. At the end it prints the address of the dashboard and a password.

**Keep the password.** HostForge cannot show it again. If you lose it, see [Locked out](#locked-out).

Next: [Quickstart](/docs/quickstart).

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

To install a certain version, for example to go back, name it:

```bash
sudo HOSTFORGE_VERSION=v0.10.0 hostforge update
```

Going back can also need the copy of the database that HostForge made before the update. The [update runbook](https://github.com/furious-fury/HostForge/blob/main/docs/vps-update.md) explains how.

## Uninstall

```bash
cd /opt/hostforge
sudo ./scripts/uninstall.sh --yes
```

This removes HostForge, its data, and the containers of every app and database. The volumes with the data of your databases and the stored files of your apps stay, and the script prints their names. Add `--keep-data` to install again later and carry on where you stopped.

## Install unreleased code

To try the newest code instead of a release, build it on the server. This also installs Go, Node.js and Git:

```bash
curl -fsSL https://raw.githubusercontent.com/furious-fury/HostForge/main/scripts/bootstrap-ubuntu.sh | sudo bash -s -- --from-source
```

To work on HostForge on your own computer, see [the development guide](https://github.com/furious-fury/HostForge/blob/main/docs/development.md).
