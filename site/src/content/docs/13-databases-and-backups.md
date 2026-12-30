---
title: Databases and backups
description: Add a database, connect an app to it, open it to the outside, and back it up.
slug: databases-and-backups
group: Concepts
order: 13
---

HostForge runs these databases in their own containers, each with its own storage:

| Database | Versions |
|---|---|
| PostgreSQL | 18, 17, 16 |
| MySQL | 8.4 |
| MariaDB | 11.4 |
| MongoDB | 8.0 |
| Redis | 8.8, 8.4 |
| Valkey | 9.0, 8.1 |

## Add a database

1. Open **Databases** and choose **Add a database**.
2. Choose the type, the project, the environment and a name.
3. Choose how much CPU and memory it may use.

A database is always in a project. The project only groups it: every app on the server can use it.

## Connect an app

The page of the database has an internal URL. Copy it into a variable of your app, such as `DATABASE_URL`, and deploy the app again. The URL works in every project on the server, and never leaves it.

All apps and databases share one private network, so the password is what protects a database.

## Outside access

A new database is private. For PostgreSQL you can turn on **Outside access** on its page to connect from your computer. Choose a port, and HostForge shows the address to use. The connection is encrypted.

Everybody can reach the port unless you list the IP addresses that may connect. Turn outside access off when you do not need it.

## Backups

1. Open **Backups** and add storage: Cloudflare R2, or any other storage that works like Amazon S3.
2. Test it there.
3. Turn on a schedule on the page of each database.

HostForge encrypts each backup before it uploads it. To read one, it needs `HOSTFORGE_ENV_ENCRYPTION_KEY` from `/etc/hostforge/hostforge.env`. **Keep a copy of that key somewhere else.** Without it, nobody can open the backups.

A backup can become a new database, or replace the data of the current one.

## Delete a database

Deleting is final and frees the disk at once. The dialog offers a last backup first. If that backup fails, HostForge deletes nothing.
