---
title: Deployments
description: The five steps of a deploy, what visitors notice, and how to go back.
slug: deployments-and-cutover
group: Concepts
order: 11
---

## What starts a deploy

- A push to the branch, when **Automatic deploy** is on.
- The **Deploy** button, which takes the newest commit of the branch.
- **Deploy again** or **Roll back** on an earlier deployment.

Two deploys can run at the same time, and others wait. One app in one environment has only one at a time. You can change the number in [Settings](/docs/settings#general).

## The five steps

1. **Get code.** HostForge gets the exact commit.
2. **Build.** It builds the image from the code.
3. **Start.** The new version starts beside the old one, with its variables.
4. **Health check.** The new version must answer on its health check path.
5. **Go live.** Caddy sends visitors to the new version.

An app with a [command before each deploy](/docs/apps-and-variables#a-command-before-each-deploy) has one more step, **Command**, between Build and Start.

The page shows the log while it runs. You can close the page: the deploy goes on. **Cancel deploy** stops it, and the old version keeps running.

## What visitors notice

Nothing. The old version keeps running until Caddy has switched and open requests had a few seconds to finish. If any step fails, the new version is thrown away and the old one stays.

An app with a [storage folder](/docs/apps-and-variables#files-that-your-app-saves) is the exception. Its old version stops before the command and the new version start, so visitors see an error until the health check passes.

## States

| State | Meaning |
|---|---|
| Waiting | In line behind other deploys |
| Deploying | One of the steps runs |
| Live | Visitors see this version now |
| Deployed | It worked, and a newer version replaced it |
| Failed | A step failed. The page says which one and why |
| Cancelled | You stopped it |

## Go back to an earlier version

Open the deployment that worked and choose **Roll back to this version**. HostForge builds that commit again and puts it live, as a new deployment. It uses the variables that you have now, and it does not change your database: the [command before each deploy](/docs/apps-and-variables#a-command-before-each-deploy) does not run.

This also works for a version that is not on the branch any more, for example after a force push. The commit must still be on GitHub.

## When a deploy fails

- **Get code.** Check that HostForge may read the repository in [Settings > Git providers](/docs/settings#git-providers).
- **Build.** The last lines of the log have the reason. Too little free disk also stops here: the build needs 10 GB free. **Settings > Cleanup** frees some.
- **Command.** Your command ended with an error, or ran for more than 10 minutes. The log has its output. Check your database before you try again: the command can have changed a part of it.
- **Start or Health check.** The app crashed or did not answer. Check that it listens on `PORT`, that its variables are there, and that the health check path answers.
