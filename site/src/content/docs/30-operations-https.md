---
title: Operations and HTTPS
description: Firewall, certificates, what to back up, and what to check when an app does not answer.
slug: operations-https
group: Operations
order: 30
---

## Firewall

- Open TCP ports **80** and **443** for Caddy. Port 80 is needed for certificates and for the first visit over plain HTTP.
- Keep the port of HostForge itself (**8080**) on `127.0.0.1`. Caddy forwards the dashboard to it.
- Open another port only for a database with outside access.

HostForge also stops apps from reaching `http://169.254.169.254`. Some cloud providers keep data and keys of the server there. If an app needs it, such as for a role on AWS, turn the rule off. It stays off after an update:

```bash
sudo systemctl disable --now hostforge-block-metadata
```

## Certificates

Caddy gets and renews the certificates by itself. HostForge shows the state of each one on the **Domains** page, with the reason when one is missing. The usual reason is a DNS record that does not point at this server.

## Back up HostForge itself

HostForge copies its own database every 6 hours and keeps the copies for 14 days. It also makes one before an update changes the database. These copies are on the same server, so also keep these somewhere else:

- `/var/lib/hostforge`
- `/etc/hostforge/hostforge.env`, which has the encryption key

A copy of the database without that key does not restore your variables and passwords.

## Your own proxy in front of HostForge

Pass on the `Host` header as the browser sent it. HostForge refuses changes and live logs that seem to come from another site.

Set `X-Forwarded-Proto` to `https`, and forward **WebSocket upgrade** headers for `/api/deployments/*/logs/live`. Allow connections to stay quiet for a few minutes, because a build can print nothing for a while.

## When an app does not answer

1. Open the app. Its status says if it runs, crashes or was never deployed, and its **Logs** tab says why.
2. Open **Domains**. It shows broken addresses first, with the fix.
3. Open **Health**. It checks Docker, Caddy and the webhook address. **Sync routes** writes all routes again.
4. If the dashboard does not open either, run this on the server:

```bash
sudo systemctl status hostforge-server caddy docker
sudo journalctl -u hostforge-server -n 50
```
