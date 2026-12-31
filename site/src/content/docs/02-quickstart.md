---
title: Quickstart
description: From a new server to your first live app.
slug: quickstart
group: Getting started
order: 3
---

You need a server with HostForge on it. If you do not have one yet, start with [Installation](/docs/installation).

## Your first app

1. Open the address that the installer printed, and sign in with the password below it.
2. **Address.** Take the free address, or use your own domain. You can change it later.
3. **GitHub.** HostForge creates a GitHub App for you. Choose which repositories it may read.
4. **First app.** Pick a repository and a branch, and deploy. The page shows the build while it runs.

When it is done, the page shows the address of your app.

If the deploy fails, the page says why. You can add variables there and try again.

## Then

- **Push to the branch.** HostForge deploys it by itself.
- **[Add a database](/docs/databases-and-backups)** and copy its internal URL into a variable of your app.
- **[Add your own domain](/docs/domains-and-caddy)** to the app.
- **[Link your GitHub account](/docs/settings#access)** to sign in without the password.

## Add another app

1. Choose **New project**, or open a project that you have.
2. Choose **Add a service**, then the app.
3. Pick the repository and the branch, check the [build settings](/docs/apps-and-variables), and deploy.

## Rename, archive or delete a project

On the **Projects** page, open the three dots on a project.

- **Rename** changes only the name. Addresses that your apps have stay the same.
- **Archive** hides the project from the list. Its apps keep running, and a push still deploys them. To get it back, choose **Archived** on the Projects page, then **Restore**.
- **Delete** removes the project with its apps, deployments, logs, domains and variables. **You cannot undo this.** If the project has databases, delete those first. The menu shows which ones.
