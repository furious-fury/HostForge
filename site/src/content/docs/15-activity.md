---
title: Activity
description: See what changed on the server, when, and what failed.
slug: activity
group: The dashboard
order: 15
---

**Activity** is one list of what changed on the server, newest first. It covers projects and services, domains, databases, backups and settings. A new entry shows by itself within 15 seconds.

Deploys are not in this list, because they have their own page: **Deployments**.

## Read the list

Each entry says what happened, to what, and in which project. An entry that failed has a red **Failed** and the reason. An app that stopped working and a disk that is almost full have a red **Problem**, and there is another entry when it is over. Choose an entry to open the page it is about.

## Find something

| Filter | What it does |
|---|---|
| Project | Shows one project |
| Type | Shows only projects and services, domains, databases, backups or settings |
| Result | Shows only what failed, or only what worked |
| More filters | One service of a project, and the first and last day |

The filters are part of the address of the page, so you can save or share a search as a link.

## Examples

- **"Did last night's backup work?"** Set Type to Backups and look at the newest day.
- **"What changed before the site broke?"** Pick the project and the day. Then look at **Deployments** for the same time.
- **"What needs my attention?"** Set Result to Failed. To hear about it without looking, set up [notifications](/docs/notifications).
