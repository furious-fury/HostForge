---
title: Notifications
description: Get a message in Slack, Discord, Telegram or by email when a deploy, an app, a job or a backup fails, or when the disk is almost full.
slug: notifications
group: The dashboard
order: 17
---

HostForge sends you a message when something needs you: in Slack, Discord, Telegram or by email. Set it up in **Settings > Notifications**. You can add more than one channel, and each one gets the messages that you choose.

## Add a channel

Each service needs something else, so get that first.

- **Slack:** make an app at `api.slack.com/apps`, turn on **Incoming Webhooks**, and choose **Add New Webhook to Workspace**. Pick the channel, then copy the webhook address.
- **Discord:** open the settings of the channel, then **Integrations > Webhooks**. Make a webhook and choose **Copy Webhook URL**.
- **Telegram:** write to `@BotFather` and send `/newbot`. It gives you the bot token. Then write to your new bot, because a bot cannot start a chat. You also need the chat ID: `@userinfobot` tells you your own. For a group, add your bot to the group and use the ID of the group.
- **Email:** the name and port of a mail server, a username and password, and the addresses to send from and to. Any normal mail server works, such as Gmail, Resend or your own. Gmail needs an [app password](https://support.google.com/accounts/answer/185833).

Then, in HostForge:

1. Open **Settings > Notifications** and choose the service.
2. Fill in the form, and choose the messages.
3. Choose **Add and send a test**. HostForge saves the channel only if the test arrives.

HostForge encrypts these settings. It never shows a webhook address, a bot token or a password again. Choose **Change** on a channel to use other ones.

## Ports for email

| Port | What happens |
|---|---|
| 587 | The usual one. The connection starts open and becomes encrypted before the password goes over it |
| 465 | Encrypted from the start |
| 25 | Many server providers block it. Use 587 or 465 |

HostForge never sends a password over a connection that is not encrypted.

## What you get

| Message | When | At first |
|---|---|---|
| A deploy failed | Each time. A cancelled deploy sends nothing | On |
| An app stopped working | After it crashes or is down for two minutes, and again when it runs | On |
| A backup of a database or of files failed | The first time, and again when a backup works | On |
| A scheduled job failed | The first time, and again when it works | On |
| The disk is almost full | 5 GB before HostForge stops new deploys, and again when there is space | On |
| A deploy worked | Each time | Off |

A message names the project, the service and the environment, and says why. A message about a deploy also has the commit. When the dashboard has an address, a link opens the right page.

A message never has lines from a log, because a log can show a password.

One app sends at most one message about a crash each hour. An app that you stop sends nothing. The same problems are also in [Activity](/docs/activity), with or without a channel.

## When a message does not arrive

HostForge tries again for about two and a half hours. After that it drops the message, and the channel in **Settings > Notifications** says what is wrong. **Send a test** tries it at once.

**HostForge cannot tell you that the server is down.** The messages come from the server itself. To hear about that too, let a service outside the server check the address of your app.
