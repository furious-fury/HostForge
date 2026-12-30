---
title: Apps and variables
description: Add an app, change how it is built, and give it its settings and passwords.
slug: apps-and-variables
group: Concepts
order: 10.5
---

An app is a repository on GitHub that HostForge builds and runs.

## How it is built

For most apps you change nothing. Railpack finds the language and works out the commands. If Railpack does not know the project and the repository has a `Dockerfile`, HostForge uses that.

You can change these in the **Settings** tab of the app. They are the same in production and staging, and a change needs a deploy.

| Setting | When to change it |
|---|---|
| Root folder | The repository has more than one app |
| Runtime | You want Bun |
| Port | Your app listens on another port than 3000 |
| Install, build and start command | Railpack picks the wrong one |
| Health check path | `/` does not answer with a normal page |

Your app must listen on the port that HostForge gives it as `PORT`.

## Branches and automatic deploys

Each environment has its own branch, also in the **Settings** tab. With **Automatic deploy** on, every push to that branch goes live. With it off, only you start a deploy.

## Variables

Variables hold what your app reads when it starts, such as passwords and addresses. Production and staging have their own.

- Add them in the **Variables** tab of the app, one by one or with **Import .env**.
- A **shared variable** is for every app in one environment of a project. Add it in the **Variables** tab of the project. A variable of the app with the same name wins.
- A change works from the next deploy.

**Keep your own copy of each value.** HostForge encrypts it and never shows it again.

## Files that your app saves

Each deploy starts with a clean copy of your code. **Files that the app wrote are gone after a deploy.** Keep them in a database or in storage such as Cloudflare R2.

## When an app crashes

HostForge starts it again. If that keeps happening, the app shows **Crashing** with the number of restarts, and its **Logs** tab says why. An app that needs more memory than its limit also stops: see [Settings](/docs/settings#general). [Notifications](/docs/notifications) can tell you about a crash.
