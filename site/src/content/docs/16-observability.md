---
title: Observability
description: See how busy the server is, how long deploys take, and which requests to HostForge fail.
slug: observability
group: The dashboard
order: 16
---

**Observability** shows numbers over time. Pick the last hour, 24 hours, 7 days or 30 days at the top. The choice stays when you change tabs.

## Server

Charts of CPU, memory, network and disk for the whole server. HostForge saves one number every minute and keeps it for 30 days.

An empty column means that HostForge did not run at that time.

- **Memory stays close to 100%.** Lower the limit of your apps in **Settings > General**, or move to a larger server.
- **Disk grows.** Open **Health** to see what uses it, and **Settings > Cleanup** to keep less. When too little is free, HostForge refuses new deploys, and the running apps keep working.

## Deploys

How many deploys ended and failed, how long one usually takes, and which step is the slowest. You can look at one project or one app. Choose the number of failed deploys to see them.

The chart shows the time of each deploy that worked. The table below it splits a deploy into its steps, so you see if the build, the start or the health check takes the time.

## Requests

These are requests to **HostForge itself**: from the dashboard, from GitHub and from scripts. **Visits to your apps are not in here.**

- **HostForge failed** counts errors of HostForge. This number should be 0.
- **Refused** counts requests that were not allowed or not correct, such as a page that does not exist.
- **95 of 100 are faster than** shows how slow the slow ones are.

The list below shows each request. Each one has an ID, which finds the matching lines in the server log:

```bash
sudo journalctl -u hostforge-server | grep <the ID>
```

Requests from strangers, such as a wrong password or a webhook with a wrong signature, are only in that log. HostForge keeps the last 5,000 requests in the list. The charts go back 30 days.

## One app or database

The numbers of a single app or database are on its own page, in the **Metrics** tab.
