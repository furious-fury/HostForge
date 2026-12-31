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

An app with several parts, such as a website with a worker and Redis, can run from its `docker-compose.yml`: see [Docker Compose](/docs/docker-compose).

You can change these in the **Settings** tab of the app. They are the same in production and staging, and a change needs a deploy.

| Setting | When to change it |
|---|---|
| Root folder | The repository has more than one app |
| Build type | You want Bun, or [Docker Compose](/docs/docker-compose) |
| Port | Your app listens on another port than 3000 |
| Install, build and start command | Railpack picks the wrong one |
| Command before each deploy | Your app needs [something done first](#a-command-before-each-deploy) |
| Health check path | `/` does not answer with a normal page |

The root folder can be a link to another folder of the same repository. HostForge does not build a link that leads out of it.

Your app must listen on the port that HostForge gives it as `PORT`.

Name the version of your language in the repository, such as `"engines": { "node": "22" }` in `package.json`. Without it, an update of HostForge can move the app to a newer version on its next deploy.

## A command before each deploy

Some apps must update their database tables before a new version starts. Put that command in **Settings > Build and run > Command before each deploy**:

| App | Command |
|---|---|
| Prisma | `npx prisma migrate deploy` |
| Laravel | `php artisan migrate --force` |
| Django | `python manage.py migrate` |

It runs once for each deploy, in the new version, with the variables and the storage of the app. It does not run again when the app restarts. Its output is in the deploy log.

**If the command fails, the deploy stops and the old version stays.** It also stops after 10 minutes.

Good to know:

- HostForge cannot undo what the command did to your database before it stopped.
- The old version still runs while the command changes the tables. Adding a column is safe. Remove a column only in a later deploy, when no version uses it any more.
- An app with a storage folder is offline while the command runs.
- A rollback does not run the command.
- For an app with [Docker Compose](/docs/docker-compose), add a part to the file that runs first and ends.

## Scheduled jobs

A job runs a command of your app at fixed times, such as sending emails every morning.

1. Open **Jobs** in the menu and choose **Add a job**.
2. Choose the app. Type a name and the command, such as `npm run cleanup`.
3. Choose how often it runs, and check the time zone.
4. Choose **Add job**, then **Run now** to try it.

The output shows live while the command runs. HostForge keeps the output of the last 50 runs.

The **Jobs** page shows the jobs of every app, when each one runs next and how its last run ended. The **Jobs** tab of an app has only its own.

Each run has its own container of the version that is live, with the variables, databases and storage of the app. It has the same memory and CPU limits as the app, on top of what the app itself uses.

Good to know:

- **If a job starts to fail, Overview shows it.** [Notifications](/docs/notifications) can tell you too.
- A job runs once at a time. If it still runs at its next time, HostForge leaves that time out.
- A run stops when it takes longer than its time limit. The limit is 60 minutes unless you change it.
- When the app is stopped, its jobs wait. **Run now** still works.
- During a restore of the app's files or of a database that it uses, its jobs wait too. A restore cannot start while such a job runs.
- If HostForge was off at the time of a job, the job runs once when HostForge is back.
- A deploy does not stop a job. The run ends in the old version, and the next one uses the new version.
- Four jobs run at the same time on the server. More jobs wait for their turn.
- Production and staging have their own jobs.
- An app with [Docker Compose](/docs/docker-compose) cannot have jobs yet.

## Branches and automatic deploys

Each environment has its own branch, also in the **Settings** tab. With **Automatic deploy** on, every push to that branch goes live. With it off, only you start a deploy.

## Variables

Variables hold what your app reads when it starts, such as passwords and addresses. Production and staging have their own.

- Add them in the **Variables** tab of the app, one by one or with **Import .env**.
- A **shared variable** is for every app in one environment of a project. Add it in the **Variables** tab of the project. A variable of the app with the same name wins.
- A change works from the next deploy.

**Keep your own copy of each value.** HostForge encrypts it and never shows it again.

## Files that your app saves

Each deploy starts with a clean copy of your code. **Files that the app wrote are gone after a deploy**, unless they are in a storage folder. Use one for uploads or a SQLite file:

1. Open **Storage** in the menu and choose **Add folder**.
2. Choose the app and type the folder, such as `/data`.
3. Deploy the app. From then on, files in that folder stay.

The **Storage** page shows every folder and its size. The **Settings** tab of an app has the folders of that app.

Good to know:

- Your code is in `/app`. If your app writes to `./data`, the folder is `/app/data`. You cannot keep `/app` itself.
- Files that the app wrote before you added the folder do not move into it.
- Production and staging have the same folders, but each has its own files.
- **A deploy makes the app go offline for a moment.** HostForge stops the old version before it starts the new one, because two versions that write to one SQLite file can break it. If the new version fails, the old one starts again.
- **Turn on backups for these files** in the **Backups** tab of the app. See [Backups](/docs/databases-and-backups#backups).
- When you remove a folder, its files are deleted after the next deploy. When you delete the app, they are deleted at once.

If your own Dockerfile uses a user other than root, make the folder there and give it to that user. Otherwise the app cannot write to it: `RUN mkdir -p /data && chown app /data`.

## When an app crashes

HostForge starts it again. If that keeps happening, the app shows **Crashing** with the number of restarts, and its **Logs** tab says why. An app that needs more memory than its limit also stops: see [Settings](/docs/settings#general). [Notifications](/docs/notifications) can tell you about a crash.
