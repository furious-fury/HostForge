---
title: Introduction
description: What HostForge is, and the few words you need to know.
slug: introduction
group: Getting Started
order: 1
---

HostForge turns one Linux server into a place for your apps and databases. Connect a GitHub repository, and HostForge builds it, runs it, and gives it an address with HTTPS. You use it in the browser.

## Is it for you?

It fits when you have one server, your code is on GitHub, and you want deploys on push without a monthly bill for each app.

It does not do these things today:

- It runs on one server, not on a group of servers.
- It has one owner. There are no accounts for a team.
- It gets code from GitHub only.

## The words

- A **project** groups things that belong together, such as a website and its database.
- Each project has two **environments**: production and staging. Each one has its own running copy, variables and addresses.
- A **service** is an app or a database in a project.
- A **deployment** is one try to build and start a version of an app.
- A **domain** is an address that leads to an app.

The API and a few settings use an older word, `application`. It means a project.

## Next

Follow [Installation](/docs/installation), then [Quickstart](/docs/quickstart).
