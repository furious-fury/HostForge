---
title: Domains
description: The free address of an app, your own domain, and certificates.
slug: domains-and-caddy
group: Concepts
order: 12
---

Every app gets an address with its first deploy. You can add your own domains beside it.

## The free address

Without your own domain, an app gets a name with the IP address of the server in it, such as `web-shop.198-51-100-7.sslip.io`. That is the app `web` in the project `shop`. Staging adds `-staging` to the first part. The address stays the same across deploys.

[sslip.io](https://sslip.io) is a public service that turns such a name into the IP address. Know its limits:

- **HTTPS can be late.** Everyone who uses sslip.io shares one limit for certificates. Until yours arrives, the app opens over plain HTTP, so do not send passwords over it. HostForge switches to HTTPS by itself.
- **It can stop.** If sslip.io does not answer, these addresses do not work. Your apps keep running.
- **Cookies can leak.** An app that sets a cookie for all of `.sslip.io` shares it with every other site there.

To avoid all three, set your own domain for the whole server in [Settings > Address](/docs/settings#address). Your apps then get names under it.

## Add a domain to an app

1. Open the app and choose the **Domains** tab.
2. Choose **Add domain** and write the name, such as `shop.example.com`.
3. Create the DNS record that the page shows, where you manage the domain.
4. Choose **Check again** on the page until the record points here.

Caddy then gets the certificate by itself. That usually takes a minute after the DNS record works.

## When a domain does not work

The **Domains** page in the menu lists every address on the server, with the broken ones first.

| Problem | What to do |
|---|---|
| The record points elsewhere | Change it to the IP address that the page shows. DNS can take a few hours |
| No certificate | Check the DNS record, and that the firewall allows ports 80 and 443 |
| The web server did not accept the name | Correct the name. Your other addresses still work |

HostForge writes the settings of Caddy itself and checks them first, so one wrong domain does not break the others. If somebody changed or deleted that file, **Sync routes** on the **Health** page writes it again.
