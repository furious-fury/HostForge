---
title: Settings
description: Change the limits of your apps, the address of the dashboard, the connection to GitHub, the messages you get, and who signs in.
slug: settings
group: The dashboard
order: 14
---

**Settings** has five tabs: General, Address, Git providers, Notifications and Access. A saved change needs no restart.

## General

- **Look.** Light, dark or the same as your computer, and an accent color. Each browser keeps its own choice.
- **Limits for each app.** The most memory and CPU that one app may use. An app that needs more memory than its limit stops and starts again. A new limit starts at the next deploy of each app.
- **Deploys.** How many can run at the same time, from 1 to 8. Others wait in line. A small server builds better with one or two.
- **Version.** Which version runs, and since when.

Keep a memory limit. Without one, a single app can take all the memory and stop the others.

The [environment file](/docs/environment-variables) gives the first value of the limits, the deploys and the sign-in time. After you save one here, the saved value wins.

## Address

This tab shows the address of the dashboard and the names that your apps get. Without your own domain, both use a free `sslip.io` address. [Domains](/docs/domains-and-caddy) explains its limits.

To use your own domain:

1. Write the name, such as `forge.example.com`, and choose **Check DNS**.
2. Make the two DNS records that HostForge shows: one for the dashboard, and one with a `*` for your apps.
3. Wait until both say "Points here". HostForge checks again by itself.
4. Choose **Use this domain**, then open the new address. It signs you in by itself.

**A change stops old links.** Apps get new names under the new domain, and their old generated links stop working. Domains that you added to an app stay the same.

GitHub does not learn a new address by itself. The page shows the webhook URL and the callback URL to change in your app on GitHub. Until you do, a push does not deploy, and you cannot sign in with GitHub.

## Git providers

HostForge gets your code through your own GitHub App. This tab shows which GitHub accounts it can read.

- **A repository is missing?** Choose **Change on GitHub** next to the account, allow the repository there, and then choose **Check again**.
- **The code is in another account or organization?** Choose **Add it on GitHub**, then **Check again**.
- **An account says "Paused"?** Its apps keep running, but a deploy fails until you allow the access again on GitHub.

**Disconnect** makes HostForge forget its keys for GitHub. Your apps keep running, but a push does not deploy, and private repositories cannot be deployed until you connect again.

## Notifications

HostForge can send you a message in Slack, Discord, Telegram or by email when something fails. [Notifications](/docs/notifications) explains the setup and each message.

## Access

- **Your name.** Shown on Overview, and on the sign-in page of a browser that signed in before.
- **Your password.** At least 12 characters. A new one signs out every other browser.
- **Your GitHub account.** Link it to sign in with one click. No other GitHub account can sign in.
- **Where you are signed in.** Every browser with its last use. Sign out one, or all others at once.
- **Stay signed in.** How long until you sign in again. A change counts from your next sign-in.

A password or GitHub is enough, but set up both. Then you still get in when you lose one. If you lose both, see [Locked out](/docs/installation#locked-out).
