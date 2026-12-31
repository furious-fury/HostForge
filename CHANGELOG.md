# Changelog

All notable changes to HostForge are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning follows [Semantic Versioning](https://semver.org/): `0.MINOR.PATCH`
while pre-1.0 (ADR-0002 §24.1) — a `MINOR` bump may still include breaking
changes, since the API has not yet reached 1.0 stability.

## [Unreleased]

## [0.10.0] - 2026-12-31

A new dashboard from the first screen to the last, a guided setup, and a sign-in
with a password or GitHub. Apps get a working address without a domain, and can
keep files, run on a schedule, or come from a Docker Compose file. This release
also fixes security problems, so update soon.

**Before you update from 0.9.8**

1. Name the versions that your apps need. An app that does not name its Node.js
   version moves from 22 to 26 on its next deploy. To stay on 22, add
   `"engines": { "node": "22" }` to its `package.json`. Go moves from 1.25 to 1.26,
   and Rust from 1.89 to 1.98.
2. Let running deploys and backups finish.
3. Run the update: `cd /opt/hostforge && sudo ./scripts/vps-update-and-smoke.sh`.
   From then on, `sudo hostforge update` does it.

**After the update**

1. Sign in again, with the admin secret that you have now. Then set a password or
   link GitHub in Settings > Access.
2. Open the HTTP port for the free addresses: `sudo ufw allow 80/tcp`.
3. If you put your own proxy in front of HostForge, let it pass on the `Host`
   header.
4. If an app gets its keys from the cloud provider, such as with a role on AWS,
   run `sudo systemctl disable --now hostforge-block-metadata`.

This release changes the database. HostForge saves a copy first, and going back to
0.9.8 needs that copy. `docs/vps-update.md` has the steps.

### Added

- **A new look.** The dashboard is rebuilt on one design, with light and dark
  mode, a choice of accent colors, and every page also made for a phone. The
  menu lists databases, domains, backups and activity, and the search opens
  with Ctrl K from everywhere.
- **Projects and apps.** What was called an application is now a project, and the
  things in it are apps and databases. The API keeps the older names.
- **Crashed apps show.** An app that ends by itself now reads as crashing, with
  the number of restarts, on Overview and on its page.
- **Apps get a working address without a domain.** Until a platform domain is
  registered, each deployed app gets a free `sslip.io` address that contains
  the server's IP, such as `web-shop.198-51-100-7.sslip.io` (ADR-0002 §22.3).
  It stays the same across deploys. Everyone who uses `sslip.io` shares one
  certificate limit, so the app opens over HTTP until its certificate arrives,
  and the service page says why. Registering a platform domain moves the
  addresses under it. Servers installed before this release must open the HTTP
  port first: `sudo ufw allow 80/tcp`.
- **Outside access to a PostgreSQL database turns on from its page.** Pick the
  port, and list IP addresses if only those may connect. It needs no config
  file and no domain: without one it uses the free `sslip.io` address of the
  server.
- **A Databases page.** It lists every database in every project with its state,
  storage, last backup and outside access, and warns when a database has no
  backup schedule.
- **A new setup.** Three steps take you from a new server to a live app: address,
  GitHub, first app. It shows the first deploy live, and after a failure it says
  why and lets you add variables and try again. It opens where you stopped.
- **Sign in with GitHub.** Link your GitHub account once, and that account signs
  in from then on. Another account is refused.
- **A password that the installer makes for you.** It works beside GitHub, so one
  of the two is enough, and you can change it in Settings. The installer no longer
  asks you to make up an admin secret. That secret is now for scripts that call
  the API. On an existing server it opens the dashboard until you set a password
  or link an account.
- **Your name on the dashboard.** The setup asks for it. The sign-in page shows
  it only in a browser that signed in before.
- **Access settings.** Change your name, password and GitHub account, see every
  browser that is signed in, and sign out one or all others.
- **`sudo hostforge login`.** It prints a link that signs you in once, for 15
  minutes, such as when you lost the password. The link signs out every other
  browser.
- **HostForge tells you when a new version is out.** The menu then shows "Update
  available" with the command and a link to what is new. The server asks GitHub
  for the newest release when it starts and every 6 hours.
- **`sudo hostforge update`.** It installs the newest release and restarts
  HostForge. A server installed from source pulls and builds instead.
- **Sessions that really end.** Signing out ends the session on the server, not
  only in the browser, and you can end the session of another device. Everyone
  signs in once more after this update.
- **A new sign-in page.** It says if the admin secret is wrong, if there were too
  many tries, or if the server does not answer. A link to another site can no
  longer send you there after the sign-in.
- **Setup without a domain.** The dashboard can have a free sslip.io address with
  HTTPS. An own domain is now optional and no longer needs GitHub first. The
  bare IP address keeps working beside the free one.
- **HostForge knows if GitHub reaches it.** It asks GitHub when no webhook came
  in yet, so the UI does not promise a deploy on push that cannot happen.
- **A new Settings page with tabs.** General changes the memory and CPU limit of
  apps, the number of deploys at the same time, and how long you stay signed in.
  The environment file gives the first values. A saved value wins and needs no
  restart. Address checks the DNS records of a new domain before you change to
  it. Git providers shows which GitHub accounts HostForge can read.
- **A Domains page.** It lists every address on the server, with the broken ones
  first and a link to the fix.
- **Free addresses while you develop.** `scripts/dev-server-wsl.sh` now gives
  every deployed app an address such as `http://web-shop.localhost`.
- **A Backups page.** It shows the last and the next backup of every database and
  of the files of apps, with failed ones and databases without a schedule first.
  You add, test and remove the bucket for backups there, no longer in Settings. It
  also keeps the backups of deleted databases, and makes a new database from one.
- **A clearer Health page.** Each server check says what it does and how to fix
  it. You check and sync routes there, no longer in Settings. It shows what uses
  the disk, and has a report to copy into a bug report.
- **An Activity page.** One list of what changed on the server: projects,
  domains, databases, backups and settings, with what failed and why. Filter it
  by project, service, type, result and date. It replaces the Activity tab of a
  project.
- **A clearer Observability page.** The history of CPU, memory, disk and network
  goes back 30 days and survives a restart. Before, it was 30 minutes. The page
  also shows how long deploys take, how many fail and the slowest step, and the
  requests to HostForge itself with their response time.
- **Scheduled jobs.** The new Jobs page lists the jobs of every app, and an app
  has a Jobs tab with its own. A job runs a command of the app at
  fixed times, such as `npm run cleanup` every night. It runs in its own
  container of the live version, with the variables, databases and storage of the
  app. The page of a job shows its output live and keeps the last 50 runs. "Run
  now" starts it at once. When a job starts to fail, Overview shows it and
  HostForge can send a message. Docker Compose apps have no jobs yet.
- **Backups for the files of apps.** An app with a storage folder has a Backups
  tab. Turn on a schedule, and HostForge copies all its folders to your bucket,
  encrypted, while the app keeps running. SQLite files are copied safely. You
  can download the files of a backup, or put them back. Before it puts them
  back, HostForge backs up the files that you have now. The Backups page lists
  databases and app files together. The volumes of Docker Compose apps have no
  backups yet.
- **Actions for a project on the Projects page.** The three dots on a project
  rename, archive or delete it, or open its shared variables and the page to add a
  service. When a project still has databases, the menu lists them, because they
  must be deleted first.
- **A command before each deploy.** The settings of an app have a field for a
  command that runs once in the new version before it goes live, such as
  `npx prisma migrate deploy`. It has the variables, databases and storage of the
  app, and its output is in the deploy log. If it fails, or takes more than 10
  minutes, the deploy stops and the old version stays. A rollback does not run it.
- **Docker Compose.** Choose it when you add an app, and HostForge reads the
  `docker-compose.yml` in your repository, or the file that you name, and shows
  what will run before anything starts. You choose which part gets the address.
  The other parts open no port. The page of the app shows each part with its
  status, and its logs show all parts together or one of them. Named volumes
  keep their files after a deploy. If one part fails, the old version comes back
  with all its parts. HostForge refuses a file that asks for control of the
  server or for its folders, and names the lines to change. It does not back up
  a database inside a Compose file.
- **Storage for apps.** Add a folder such as `/data` to an app, and its files
  stay after a deploy. The new Storage page lists the folders of every app with
  their size, and the settings of an app show its own. Each environment has its
  own files. A deploy of an app with storage stops the old version before the
  new one starts, so the app is offline for a moment. If the new version fails,
  the old one starts again. Other apps still have no downtime.
- **Automatic cleanup.** Settings has a Cleanup tab. Choose how often HostForge
  cleans up, and how much it keeps of app images, build cache, build logs and app
  logs. "Clean up now" starts one at once, and the page shows how much space came
  free. A cleanup also deletes the code of deleted apps. It never touches
  databases, backups or running apps.
- **Messages in Slack, Discord, Telegram or by email.** Settings has a
  Notifications tab. Pick a service, fill in its form and choose the messages: a
  deploy failed or worked, an app stopped working, a backup failed, and the disk
  is almost full. A problem sends one message when it starts and one when it is
  over.
- **HostForge watches your apps and the disk all the time**, also when nobody has
  the dashboard open. Activity shows when an app stopped working and why, and
  when it ran again. It also shows when the disk is almost full, before that
  stops your deploys.
- **A new token for scripts.** `sudo hostforge new-api-token` replaces the token
  that scripts use for the API. Use it when somebody else may have seen the old
  one. 
### Changed

- **Build logs older than 90 days are deleted**, and the log of an app stays below
  100 MB from its next deploy on. Before, both could grow until the disk was full.
  Settings > Cleanup changes the limits or turns them off. New databases get the
  same 100 MB limit for their log.
- A new logo in the app and on the website: an H made of blocks. The browser tab
  of the dashboard has an icon now.
- The website has the look of the dashboard: a new landing page and docs that
  match. On a phone, the docs have a menu now, so every page is within reach.
- **Railpack goes from 0.23.0 to 0.46.2, and with it some default versions.** An
  app that does not name its Node.js version moves from 22 to the current
  long-term version (26 today) on its next deploy. Go moves from 1.25 to 1.26 and
  Rust from 1.89 to 1.98. To stay on a version, name it in the repository, such as
  `"engines": { "node": "22" }` in `package.json`.
- Railpack comes with HostForge now. It no longer uses the one on the server, and
  `HOSTFORGE_RAILPACK_BIN`, `HOSTFORGE_RAILPACK_VERSION` and
  `HOSTFORGE_RAILPACK_FRONTEND_IMAGE` do nothing. You can delete these lines from
  `/etc/hostforge/hostforge.env`. The first deploy after the update takes a little
  longer.
- **Logs wrap long lines by default.** The "Wrap" button turns it off.
- **"Add a database" is shorter.** It starts with one environment and a name,
  and no longer asks which apps to connect: the database page has a URL that
  works in every app. It always shows the project, and can make a new one. A
  custom size has sliders that stop at what the server has left. Daily
  backups start on when there is a bucket.
- **The pages that add a project or a service sit in the middle** of a wide
  screen.
- **Deleting a database frees its space at once.** Before, the data stayed for
  seven days. Now the dialog shows the space you get back and the apps that use
  the database, and offers a last backup. If that backup fails, nothing is
  deleted. Databases that wait for their date already can be restored until
  then, or deleted now. `scripts/purge-retained-databases-now.sh` is gone.
- **A new PostgreSQL database is always private.** With
  `HOSTFORGE_DATABASE_GATEWAYS_ENABLED=true` it used to get a public address by
  itself. That setting no longer has an effect.
- **The disk space of a database shows again.** HostForge asked Docker only for
  the total, so each database showed no size.
- **Turning off the last public address closes the port.** Before, the gateway
  kept running. A public address that could not start can now be turned off too.
- **A database's internal URL works in every project on the server.** Apps and
  databases now also join one shared network, `hostforge-shared`. Running
  containers join it after the update, without a restart. Before, only apps in
  the same environment could reach a database. Now apps can reach the databases
  and apps of other projects, and a database's password is what protects it.
- **Generated addresses are named after the service and application.** A new
  one reads `web-shop.example.com` instead of three random words. Existing
  addresses keep their names.

### Fixed

- **An update no longer looks failed on a server with a database.** The check at the
  end of `vps-update-and-smoke.sh` stopped there without a message.
- **A backup no longer hangs when the bucket stops answering.** If the upload
  broke in the middle, the backup waited forever, and so did every later backup
  of that database. Now it fails with a message, and the next one can start.
- **Deploys work after a force push.** After one, every later deploy of the app
  failed. The same happened to a repository that has a link to an absolute path.
- **You can roll back to a version that is not on the branch any more**, for
  example after a force push, or when the app now uses another branch.
- **Two apps can deploy at the same time without a clash.** Both could get the
  same port, for example after one push to a repository with two apps. Then the
  second deploy failed.
- **The last backup that worked is never deleted because of its age.** When new
  backups kept failing, the old ones still went after their days, until none was
  left. Now the newest good one stays until there is a newer one.
- **Replacing the data of a database stops the right apps.** Apps that have its
  address in a variable kept writing during the restore. Now they stop for that
  time too, and an app that you stopped yourself stays off.
- **HostForge refuses a backup schedule whose date never comes**, such as 31
  February. It saved the schedule, and then no backup ever ran.
- **A database backup that a restore used goes on its date.** It stayed for ever,
  with the backup from before the restore, and you could not delete them.
- **A deploy that HostForge could not finish never says that it worked.** When
  HostForge stopped in the last moment of a deploy, the page could show success
  while the old version was live.
- **A deploy waits while the data of its database is replaced.** The new version
  could start in the middle of the restore and write to the database.
- **You cannot start an app while the data of its database is replaced.** The
  start, stop and restart buttons say so now.
- **The first two deploys of an environment can start together.** Both made its
  network at the same moment, and then one of them failed.
- **Pop-up messages work over plain HTTP.** On a new server without HTTPS each
  one threw an error, so an action that worked looked as if it had failed.
- **The page of a database shows its real state.** It said "Running" while the
  image was still downloading, and "Provisioning" for a stopped database.
- **Short app output shows right away.** The server kept it until it had 8 KB,
  so a quiet app looked silent. When the live log cannot connect, the page now
  says so and tries again.
- **The Health page no longer warns for no reason.** It reported a failed check
  on a new server that has no address yet, and after you left a page while the
  check was running.
- **The charts show an idle server.** CPU below 0.5% drew nothing, and memory
  and disk had no history.
- **You can connect GitHub from your own computer.** GitHub refused, because it
  cannot reach a local address. HostForge now connects without a webhook there,
  so you deploy with the button.
- **Requests count as failed only when HostForge failed.** The numbers also
  counted the health check of the webhook address, every 20 seconds, and
  requests that the browser stopped because you left the page.
- **"Sync routes" repairs a changed route file.** It did nothing when no route
  had changed in HostForge, even if somebody had edited or deleted the Caddy
  file. It now always writes the file and reloads Caddy.

### Security

- **Only the browser that starts the connection to GitHub can finish it.** A link
  from somebody else cannot connect their GitHub App to your HostForge.
- **Apps are kept further apart.** A Docker Compose file cannot use the image that
  HostForge built for another app. Apps can no longer reach the address where some
  cloud providers keep data and keys of the server. If an app of yours needs it,
  such as for a role on AWS, run
  `sudo systemctl disable --now hostforge-block-metadata`. An update keeps that
  choice.
- **HostForge works out how to build an app in a closed container.** The container
  has no rights, no secrets and no access to Docker or to the files of the server.
- **The root folder of an app must be in its repository, also when it is a link.**
  Otherwise the deploy stops before the build, and the old version stays.
- **Only the dashboard itself can use your sign-in.** HostForge refuses changes
  and live logs that another site asks for in your browser, also an app on the
  same domain. No other site can show the dashboard in a frame, and the browser
  runs only scripts of HostForge. On your own domain, it always uses HTTPS. API
  clients and GitHub work as before. If you put your own proxy in front of
  HostForge, it must pass on the `Host` header.
- HostForge is built with Go 1.27.5 and with current versions of its packages
  for Git, encryption and networking. The scan for known security problems finds
  none that HostForge can reach. GitHub now repeats this scan on every change
  and once a week.
- The dashboard uses `react-router` 7.18.8, which fixes known security problems.
  Most of them are in server features that HostForge does not use.
- **The list of requests keeps only callers that HostForge knows.** Requests from
  strangers are in the server log and no longer push out your own.
- **Password guesses from many addresses do not slow down your apps.** HostForge
  checks one password at a time. If you cannot get in during such an attack, use
  GitHub or `sudo hostforge login`.
- **The installer checks what it downloads.** Railpack must have a known checksum,
  and Node.js comes from signed packages. GitHub signs a proof of how
  the release files were built. Check it with
  `gh attestation verify FILE --repo furious-fury/HostForge`.

## [0.9.8] - 2026-12-29

### Added

- **The installer is tested on a clean Ubuntu 24.04 machine.**
  `scripts/e2e-install.sh` installs HostForge in a throwaway virtual machine
  the way an operator does, then checks sign-in over HTTPS, the UI, the
  firewall and two real deploys, before and after a reboot. CI runs it when an
  install script changes, and weekly against the latest release.
- **One malformed domain can no longer block every other domain's
  routing.** The generated Caddy config is validated as a single unit, so a
  typo in any one custom domain used to fail validation for the whole
  fleet, deterministically, on every reconcile until an operator fixed it
  (ADR-0002 §19). The reconciler now quarantines the offending domain
  (marking it `invalid` with the validator's own output) and retries the
  rest of the fleet, up to 5 quarantines per pass. A domain create or
  update also runs the same Caddy-level check synchronously before the
  domain is ever persisted, so a typo is rejected by the request that made
  it rather than surfacing later as a fleet-wide failure. Editing an
  `invalid` domain's hostname re-admits it to the next reconcile pass.

### Changed

- **Uninstalling removes deployed applications and database containers.**
  They used to keep running without a word about it. Database volumes are
  never deleted; the script prints their names. With `--keep-data`, the
  containers stay and keep running.
- **Visitors no longer get a 502 while a deploy switches versions.** The
  old container used to be removed right after HostForge asked Caddy to
  switch, a moment before Caddy did, so requests in between got a 502. A
  background loop now removes a replaced container only after Caddy has
  stopped routing to it, plus a short grace period for requests already in
  flight. For up to about 20 seconds after a deploy both containers run; if
  Caddy keeps rejecting the new configuration, the old one keeps serving.
- **Caddy is no longer synced inline during a deploy.** A deploy's cutover
  used to call Caddy synchronously: a reload failure rolled the service's
  active deployment back to the previous one, marked the just-finished
  deploy failed, and tore down a container that was running and passing
  health checks -- all because of an edge-routing hiccup unrelated to
  whether the deploy itself succeeded (ADR-0002 §5.1, §6.1). Deploys now
  notify a background reconciler and move on; a domain with no published
  route yet reads `unpublished`, not failed, and converges automatically
  within one reconcile pass (interval via
  `HOSTFORGE_CADDY_RECONCILE_INTERVAL_SECONDS`, default 30). The same fix
  applies to domain create/update/delete, which no longer rolls back a
  database write over a Caddy hiccup either.
- **Certificate state and route state are no longer the same field.**
  `ssl_status` used to mean three different things depending on which code
  last wrote it: no upstream yet, a failed Caddy reload, or a successful
  one. It is now owned by the certificate poller, which is the only thing
  that actually inspects a certificate, and reflects only that. Whether
  Caddy is currently routing a domain is the new `publish_state` column
  (`published` / `unpublished` / `invalid`), independent of `ssl_status`.

### Removed

- The `caddy_sync` field on domain create/update/delete responses, and
  `routing_warning` on application/service delete. Both reported a
  synchronous Caddy outcome that no longer exists now that routing is
  eventually consistent; a domain's own `publish_state` reports the current
  state instead.

### Fixed

- **A server that is down can be updated or rolled back.** The update helper
  asked the running HostForge for its version first, and quit without a
  message when nothing answered.
- **`control-plane-restore.sh` can be run as documented.** It failed with
  "permission denied" unless started through `bash`.
- **The installer no longer reports success when HostForge does not start.**
  It printed "HostForge is available" as soon as the process was launched,
  even if it crashed right after. It now opens the address it is about to
  print. If nothing answers within about a minute, it fails and shows the
  last log lines.
- **HostForge can be uninstalled and installed again on the same server.**
  The documented uninstall command failed with "permission denied".
  Uninstalling left Caddy with a configuration it could not start from. A
  second install stopped to ask about a key file from the first one.
- **`uninstall.sh --keep-data` keeps the data usable.** It used to delete the
  encryption key, so the next install could not start on the kept database
  and its secrets were lost. It now keeps `/etc/hostforge` and the service
  user too.
- **A deploy no longer starts when the disk is nearly full.**
  `HOSTFORGE_RAILPACK_MIN_FREE_DISK_BYTES` was validated but never compared
  with free space, so a build could fill the disk that also holds the
  databases. A deploy below the limit now fails with `low_disk_space` before
  it clones anything, and the running version keeps serving. If free space
  cannot be measured, the deploy fails with `disk_space_check_failed`.
- **BuildKit no longer abandons its build cache on every restart.** The
  `buildkitd` service had no mount for the image's declared cache volume, so
  each start created a new anonymous Docker volume and orphaned the last
  one. The cache now lives in the `hostforge-buildkit` volume, survives
  restarts, and is trimmed to about 20 GB. Existing servers need the one-time
  steps in `docs/vps-update.md`.

## [0.9.7] - 2026-09-04

### Added

- **Deploy images are garbage collected.** Every deploy builds an image and
  nothing ever removed one, so a host's disk filled over time. A background
  reconciler now removes deploy images no deployment still needs, keeping the
  live and in-flight images plus a few recent successful builds per service and
  environment (`HOSTFORGE_IMAGE_RETENTION_PER_BINDING`, default 3). Removal does
  not force: an image the daemon still reports as in use is left alone, so the
  database keep-set and Docker's own reference counting both have to agree
  before anything is deleted. Cadence is `HOSTFORGE_IMAGE_GC_INTERVAL_SECONDS`
  (default 3600; 0 disables). Rollback rebuilds from source rather than reusing
  a stored image, so retention is a churn buffer, not a rollback requirement.

## [0.9.6] - 2026-09-03

### Fixed

- **A deploy killed ungracefully left its container running forever.** When the
  server was hard-killed (SIGKILL, OOM, power loss) during a deploy, the
  application container it had started kept running. Startup recovery marked
  the deployment interrupted, but nothing reaped the container, so it held its
  memory and host port until an operator removed it by hand. Startup now sweeps
  these: a container whose deployment ended terminal and is not the one serving
  its binding is stopped and removed, after its ownership labels are confirmed.
  The live container, an in-flight build, and non-application containers are
  never touched. The sweep runs after recovery settles deployment state and
  before deploys resume, so a new build's own container is never mistaken for
  an orphan.

## [0.9.5] - 2026-09-03

### Fixed

- **The installer aborted partway through, and 0.9.4 could not be installed
  at all.** The `KillMode` change in 0.9.4 was spliced into `install.sh` in a
  way that duplicated the closing lines of the systemd unit's here-document.
  The second copy fell outside the here-document and the shell tried to run
  it, so the script exited with `[Install]: command not found` immediately
  after writing the unit — before `systemctl daemon-reload`, before enabling
  the service, and before the rest of the install. Upgrades stopped with the
  new binary in place but the service never reloaded; fresh installs of 0.9.4
  failed outright.

  `bash -n` accepted the file, because `[Install]` is a syntactically valid
  command. The unit-writing block is now verified by executing it and
  inspecting what it produces, which is what catches this class of defect.

## [0.9.4] - 2026-09-03

### Fixed

- **Restarting the server reported in-flight deploys as build failures.** The
  systemd unit set no `KillMode`, so systemd's default sent SIGTERM to every
  process in the cgroup — including the `railpack` and `buildctl` children a
  deploy had spawned. The build died at the same instant the server was asked
  to shut down, and the deploy surfaced its child's `signal: terminated` as
  `railpack_build_failed`, sending operators to debug a build that had not
  broken. It also meant the shutdown drain, which exists so deploys are
  finished rather than interrupted, had never worked for deploys: what it was
  draining was already dead. The unit now uses `KillMode=mixed`, so only the
  server receives the signal and the drain can do its job. A deploy still
  running when the drain gives up is recorded as `interrupted`.

- **Cancelling a deploy erased the record of where it stopped.** Every
  observability write carried the context of the operation it described, so
  cancelling a deploy also cancelled the inserts documenting it — the driver
  rejected them and the only trace left was a warning in the journal. A
  cancelled deploy is precisely when those rows matter: they are the sole
  evidence of which step it reached and how long the teardown took.
  Observability writes are now detached from the work they observe, under
  their own short timeout. The same defect dropped the sample for any HTTP
  request whose client disconnected.

## [0.9.3] - 2026-09-03

### Fixed

- **Cancelling a deploy did nothing for up to 30 seconds, and the deploy then
  overwrote the cancellation.** A running operation only checked for a
  cancellation request when it renewed its lease, so a cancel could sit
  unnoticed for a full lease interval — long enough for a health check and
  cutover to finish. Cancellation is now watched on its own one-second
  ticker, separate from lease renewal.
- **A cancelled deployment could be moved back out of CANCELLED.** Because
  the cancellation is written while the deploy is still running, work still in
  flight could overwrite it — producing a row that was cancelled and failed at
  once, or, had the health check passed, putting a cancelled deploy into
  production as SUCCESS. CANCELLED is now final.

## [0.9.2] - 2026-09-03

### Fixed

- **Registering the platform domain failed with "Caddy could not apply the
  permanent platform route".** The route HostForge writes for the domain
  carried a bare `tls` directive, which Caddy 2.11 rejects, so validation
  failed and the snippet was rolled back. The permanent route now emits no
  `tls` directive at all and lets automatic HTTPS obtain a publicly trusted
  certificate for the hostname; the raw-IP bootstrap route names Caddy's
  internal CA explicitly, since no public CA issues for an IP address.

  This is the same defect fixed in the installer script in 0.9.1. That fix
  corrected the script that writes the route at install time and missed the
  code that rewrites it afterwards.

### Fixed

- **The bootstrap installer could not finish on a fresh host.** The generated
  Caddy route used a bare `tls` directive, which Caddy 2.11 rejects, so
  `caddy validate` failed and the installer stopped before starting
  HostForge — leaving an enabled service that had never run. It now uses
  `tls internal`, which is also the accurate description: a raw IP address
  cannot be issued a publicly trusted certificate, so browsers will warn until
  a real domain is configured.
- The installer's certificate check verified the chain on a certificate issued
  by Caddy's own internal CA, which can never validate. It would have failed
  every attempt against a healthy Caddy and aborted the install.
- **Connecting the GitHub App appeared to do nothing.** GitHub returns a
  one-time manifest code in the URL, and the onboarding screen waited for a
  second, easily missed click before spending it. Navigating away or
  refreshing discarded the code silently, leaving an App on GitHub that
  HostForge had no credentials for. The exchange now happens on arrival, with
  a retry offered if it fails.

## [0.9.0] - 2026-09-02

### Added

- A generic operations queue, and a worker runtime that runs jobs off it.
  Database operations are the first subsystem on it. Work is serialised by a
  lock key when it is claimed, survives a crash, and can be cancelled at a
  step boundary.
- Interrupted operations are now recovered as part of starting the runtime,
  before any worker runs, rather than by a separate loop that had to be
  called first.
- Deploys run on the operations queue too, on their own worker pool sized by
  `HOSTFORGE_DEPLOY_CONCURRENCY` (1-8, default 2). Deploys of the same service
  and environment still run one at a time; different services now run in
  parallel.
- Installs and upgrades come from published releases: a checksum-verified
  prebuilt binary and UI, downloaded over HTTPS. `HOSTFORGE_VERSION=vX.Y.Z`
  pins a specific release. Building from source is still available with
  `--from-source`.
- `scripts/uninstall.sh`, the counterpart to the installer, removing the
  service, binaries, configuration, data, and install tree.

### Changed

- **A second action on a busy database is queued rather than rejected.**
  Previously it failed with `database operation already in progress`. Only
  one operation per database still runs at a time. The admission checks this
  replaces were bypassed by four of the seven paths that enqueue work, so the
  guarantee they appeared to give did not hold.
- Shutdown drains in-flight database operations instead of cancelling them,
  and releases their leases if the drain deadline passes so the next start
  recovers immediately.
- **Cancelling a deploy now works regardless of which process started it.**
  Cancellation went through an in-memory map, so only the process that
  launched a deploy could stop it, and a restart lost the ability entirely.
- Installing no longer requires git, Go, or Node on the host. None were ever
  needed to *run* HostForge: deploys clone in-process, and application builds
  happen inside Docker. They are installed only for `--from-source`.
- Upgrades are identified by release version rather than git commit, and roll
  back by reinstalling the previous version.

### Removed

- `HOSTFORGE_RAILPACK_BUILD_CONCURRENCY`. It was parsed and validated but
  bounded nothing; `HOSTFORGE_DEPLOY_CONCURRENCY` is the knob that does.

### Fixed

- Operations for a database being deleted are cancelled instead of being left
  queued forever, invisible to the queue and polled by the UI indefinitely.
- Deleting a database with work in flight now asks that work to stop, so a
  retry succeeds shortly after rather than failing until the operation
  finishes on its own.
- The database detail screen shows the operation that is running rather than
  the most recently queued one, which could leave the progress bar reading 0%
  and apparently frozen.
- Operations that exhausted their retries were re-claimed forever; they now
  fail with `interrupted`.
- The database operation claim and the per-instance admission checks had no
  supporting index and scanned the whole table.
- A persistent database error made the gateway worker spin without yielding.
- Deploys now stop at step boundaries when cancelled, instead of running to
  completion, and no longer leave the half-built container running.
- A deploy cancelled between its health check and being marked successful was
  overwritten as successful anyway.
- Two services sharing a repository and branch, or one service deployed to two
  environments, shared a git worktree and could run concurrent checkouts in
  it. Worktrees are now per service and environment.
- Two deploys of the same repository and branch starting in the same second
  produced identical image tags and container names.
- Interrupted deploys are recorded as failed rather than silently re-run on
  the next start.
- The installer's admin-secret prompt read from the same stream the piped
  script was arriving on, so what it compared was script text rather than
  what was typed -- reporting a mismatch for two identical entries.

## [0.8.0] - 2026-08-30

### Added

- `-version` CLI flag on `hostforge-server`, and an unauthenticated
  `GET /api/version` endpoint, both reporting the release version, commit,
  and build time.
- Downgrade protection: the server now refuses to start against a database
  whose schema is newer than the binary understands, instead of silently
  running against it.
- A tagged-release GitHub Actions workflow (`.github/workflows/release.yml`)
  that cross-compiles `linux/amd64` and `linux/arm64` binaries, packages
  them with the built web UI into checksummed tarballs, and publishes a
  GitHub Release.
- `HOSTFORGE_VERSION` pinning and a `--download-release` mode in
  `scripts/install.sh`, to install a specific tagged release instead of
  building from source.
- Resource limits and hardening on every deployed application container:
  configurable memory, CPU, and process-count limits, plus `CapDrop: ALL`,
  `no-new-privileges`, and a locked-down `/tmp`.
- The Railpack build plan and detected-stack info are now persisted per
  deployment, instead of being discarded once the build finishes.
- A required encryption key, verified at startup against a stored canary —
  a key mismatch now fails loudly at boot instead of silently degrading.
- Login rate limiting on `/auth/session`.
- `Origin` header validation on WebSocket log-stream upgrades.
- Graceful shutdown on `SIGINT`/`SIGTERM`: HTTP connections and in-flight
  deploys are drained before the process exits.
- Apache-2.0 licensing (`LICENSE`, `NOTICE`, `CONTRIBUTING.md`).

### Changed

- The Go module path is now `github.com/furious-fury/HostForge` (previously
  `github.com/hostforge/hostforge`).
- The Docker client is now constructed once and shared across every deploy,
  provisioning, and metrics path, instead of each one opening its own.

### Removed

- The legacy `cmd/cli` binary. Its `deploy`/`domain` subcommands had already
  been removed from the platform; the binary itself is gone too. Use the
  HTTP API, or `hostforge-server -version` for version info.

### Fixed

- A Docker-unavailable code path in application deletion that could panic
  instead of degrading.
- A certificate-poll background loop that ignored shutdown cancellation.
- SQLite DSN pragmas that the `modernc.org/sqlite` driver was silently
  discarding (busy timeout, WAL mode, foreign keys, synchronous mode).
- Deployment event messages that were being overwritten instead of
  concatenated.
