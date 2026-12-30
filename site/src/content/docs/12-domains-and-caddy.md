---
title: Domains and Caddy
description: Service-targeted domains, DNS ownership, and safe route synchronization.
slug: domains-and-caddy
group: Concepts
order: 12
---

A domain belongs to one **environment** of a project and leads to one **app**. Caddy routes it to that service-environment binding's explicit `active_deployment_id`; HostForge never chooses a release by an unrelated global “latest success.”

Create, edit, and remove domains in the UI or v2 management API. HostForge validates the hostname, stores certificate observations, and reports Caddy synchronization outcomes. Operators still own registrar DNS and must point the hostname at the server.

## Addresses without a domain

A deployed service gets an address even when no platform domain is registered: `<service>-<project>.<server IP>.sslip.io`, for example `web-shop.198-51-100-7.sslip.io`. Staging adds `-staging` to the first part. The address stays the same across deploys.

[sslip.io](https://sslip.io) is a public DNS service that answers with the IP address written in the name. Know its limits:

- **Certificates can be late.** Everyone who uses sslip.io shares one Let's Encrypt limit. Until a certificate arrives, the app opens over plain HTTP. Do not send passwords over it. HostForge switches to HTTPS and redirects HTTP by itself.
- **It is a dependency.** If sslip.io stops answering, these addresses stop working. Your apps keep running.
- **Cookies can leak.** An app that sets a cookie for all of `.sslip.io` shares it with every other sslip.io site.
- **TCP port 80 must be open** for the plain HTTP fallback. The installer opens it. On a server installed before this feature, run `sudo ufw allow 80/tcp`.

Set your own domain in Settings > Address to avoid all four. HostForge then renames the addresses to sit under your domain, and the sslip.io links stop working.

The IP comes from `HOSTFORGE_DNS_SERVER_IPV4`, or from `HOSTFORGE_BOOTSTRAP_PUBLIC_IP`, which the installer sets. A private address gives no sslip.io names.

## Caddy configuration

HostForge writes a generated Caddy fragment and validates the root configuration before reload. Important settings include:

- `HOSTFORGE_CADDY_ROOT_CONFIG`
- `HOSTFORGE_CADDY_GENERATED_PATH`
- `HOSTFORGE_CADDY_CONTROL_PLANE_PATH`
- `HOSTFORGE_CADDY_BIN`
- `HOSTFORGE_SYNC_CADDY`
- `HOSTFORGE_DOMAIN_SYNC_AFTER_MUTATE`

The Health page checks Docker, Caddy and the webhook address, and says how to fix what fails. It cannot restart Docker or Caddy.
