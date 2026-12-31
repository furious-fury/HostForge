---
title: Databases and backups
description: Add a database, connect an app to it, and back up your databases and the files of your apps.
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

HostForge can back up databases, and the [storage folders](/docs/apps-and-variables) of apps.

1. Open **Backups** and choose **Add a bucket**. Use Cloudflare R2, or any other storage that works like Amazon S3.
2. Test it there.
3. Open the **Backups** tab of the database or the app, and turn on a schedule.

The **Backups** page shows every database and every app with files. Failed backups come first, then everything without a schedule.

The schedule says for how many days a backup stays. **The last backup that worked stays longer**, until a newer one works. So you always have one, also when new backups fail or the schedule is off. After you delete the database or the app, its backups go on their date.

### Backups of a database

A backup can become a new database, or replace the data of the current one.

**Replace data** first backs up the data that you have now. Then it stops every app that uses the database, in every project, and starts them again at the end. HostForge finds an app by the host of the database in its variables. An app that you stopped yourself stays off. When a scheduled job of such an app runs, wait until it ends or stop it first. New runs wait for the restore. A deploy of such an app waits too, and shows as **Waiting** until the restore is over. You cannot start, stop or restart the app in that time.

### Backups of the files of an app

One backup has all storage folders of the app in one environment. Each backup is a full copy, and the page shows how much space all of them can take before you turn on the schedule.

- **The app keeps running during a backup.** SQLite files are copied with SQLite's own backup, so the copy is not broken when the app writes at that moment.
- **Download** gives you the files as a `.tar.gz` file.
- **Replace files** brings the old files back. HostForge first backs up the files that you have now. Then it downloads and checks the old files, and stops the app only for the moment when the files change. When something fails before that moment, nothing changes.
- When you delete the app, its backups stay until their date. The **Backups** page lists them.
- HostForge cannot back up the volumes of a Docker Compose app yet.

### Keep the key

HostForge encrypts each backup before it uploads it. To open one, it needs two things that are on your server:

- `HOSTFORGE_ENV_ENCRYPTION_KEY` from `/etc/hostforge/hostforge.env`.
- Its own database, `hostforge.db` in `/var/lib/hostforge`.

**Keep a copy of both somewhere else, and not in the same place.** If you lose the server and one of them, nobody can open the backups in the bucket. The [operator guide](https://github.com/furious-fury/HostForge/blob/main/docs/operator-guide.md#control-plane-durability) shows how HostForge can upload copies of its own database by itself.

## Delete a database

Deleting is final and frees the disk at once. The dialog offers a last backup first. If that backup fails, HostForge deletes nothing.
