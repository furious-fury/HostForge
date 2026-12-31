# UI revamp plan

This plan lists every screen in the new HostForge UI, what it must do, and the order to build it in.
Read [design-system.md](design-system.md) first. That file says how things look. This one says what goes on each screen.

- **Who it is for:** one person who runs their own server. They know their way around a terminal.
- **What matters most:** shipping, finding out what broke, and a quick look at the state of things. Creating and configuring happen less often.
- **What this is not:** a restyle. Screens are rebuilt one at a time. Old and new live side by side until the last one is done.

## How to use this plan

1. Find the screen below. Build what its section lists, and nothing more.
2. Check its "Server" line. If it names a gap (G1 to G14), build the version that works without it.
3. Use only parts from the design system.
4. Run the [ready checklist](#ready-checklist).

If something is missing or wrong here, change this file in the same pull request.

## The map

The menu has three groups. Each item opens a page you can work on.

| Group | Item | Question it answers |
|---|---|---|
| **Workspace** | Overview | What is broken? What is running? |
| | Projects | What is deployed here? |
| | Databases | Is my data running and backed up? |
| | Storage | Which files of my apps stay, and how big are they? |
| | Jobs | What runs at fixed times, and did it work? |
| | Domains | Which addresses work? |
| **History** | Deployments | What shipped, and did it work? |
| | Activity | What else changed, and when? |
| **Server** | Observability | How is it doing over time? |
| | Backups | Can I get my data back? |
| | Health | Is HostForge itself fine? |
| | Settings | How is HostForge set up? |

**Rules for the menu**

- An item shows only when its page works. No "coming soon" items.
- No two items do the same job. Deployments shows deploys. Activity shows everything else.
- The whole menu fits on a screen 900 px high without scrolling.
- It folds down to icons on desktop. The browser remembers the choice.
- Below the menu: server health, the version, "Update available" when there is a newer release, and Sign out.
- On a phone, the bottom bar has Overview, Projects, Activity and More. More opens the full menu.

**Room to grow.** Sandboxes join in Workspace when the feature exists. New settings become tabs of Settings, not menu items: see "Later: more settings tabs".

**Left out on purpose.** Dokploy also lists Docker, its proxy files, registries, SSH keys, tags, AI, users and remote servers. HostForge manages Docker and Caddy itself, gets code through its GitHub App, and runs on one server. Those pages would be empty, or would let you break something HostForge controls.

**The names.** A project has environments. An environment has services. A service is an app or a database. A service has deployments.
Every database is in a project, also one that many projects use. The project only groups it: any app on the server can reach it.
The API and the database still say "application" for a project. Never show that word on a screen.
Production and Staging are a switch at the top of the page, not separate pages.

### Addresses

`:project`, `:env` and `:svc` are IDs for now, because the server has no short names for projects and services (G10).

| New address | Screen | Replaces |
|---|---|---|
| `/login` | 1 Sign in | same |
| `/setup` | 2 Setup | `/onboarding`, which still opens it |
| `/` | 3 Overview | same |
| `/projects` | 4 Projects | `/applications` |
| `/projects/new` | 5 New project | `/applications/new` |
| `/projects/:project/:env` | 6 Project | `/applications/:id`, `.../services` |
| `/projects/:project/:env/domains` | 7 Project domains | `/applications/:id/domains` |
| `/projects/:project/:env/variables` | 8 Project variables | `/applications/:id/environment` |
| `/projects/:project/settings` | 9 Project settings | `/applications/:id/settings` |
| `/projects/:project/services/new` | 10 Add a service | `.../services/new` |
| `/projects/:project/services/new?type=database`, `/databases/new` | 11 Add a database | `.../services/new` |
| `/projects/:project/:env/:svc` | 12 Service, or 20 Database | `.../services/:id` |
| `/projects/:project/:env/:svc/deployments` | 13 Deployments | `.../deployments` |
| `/projects/:project/:env/:svc/deployments/:dep` | 14 Deployment | `/deployments/:id` |
| `/projects/:project/:env/:svc/logs` | 15 Logs | `.../logs` |
| `/projects/:project/:env/:svc/metrics` | 16 Metrics | `.../metrics` |
| `/projects/:project/:env/:svc/variables` | 17 Variables | `.../environment` |
| `/projects/:project/:env/:svc/domains` | 18 Domains | `.../domains` |
| `/projects/:project/:env/:svc/jobs`, `.../jobs/new`, `.../jobs/:job` | 31 Scheduled jobs | new |
| `/projects/:project/:env/:svc/settings` | 19 Service settings | `.../settings` |
| `/activity` | 21 Activity | `/applications/:id/activity` |
| `/observability`, `/observability/deploys`, `/observability/requests` | 22 Observability | same |
| `/settings`, `/settings/address`, `/settings/git`, `/settings/notifications` | 23 Settings | same |
| `/databases` | 24 All databases | new |
| `/domains` | 25 All domains | new |
| `/jobs`, `/jobs/new` | 32 All jobs | new |
| `/deployments` | 26 All deployments | same |
| `/backups`, `/backups/storage/new`, `/backups/storage/:id` | 27 Backups, and adding or editing its storage | new |
| `/health` | 28 Health | `/status` |

Old addresses redirect to the new ones. Today's screens already use `/projects`, and `/applications` redirects there. `/projects/:project` goes to its production environment.
Screens 4 to 28 are at their new addresses. The tabs of a database are `/backups` and `/settings`.
`/settings` opens the General tab. `/docs` is gone and opens Settings, which links to the documentation.

## Rules for every screen

- **States:** loading, empty, could not load, and signed out. A filter that finds nothing has its own words.
- **Live data** says when it was last updated if it stops updating.
- **Every action** shows that it is busy, then that it worked or why it did not.
- **An error** shows the request ID to copy, when the answer has one (G8).
- **Restart, Stop, Roll back and Delete** ask first.
- **Signing in again** returns to the page you were on.

Phone levels: **made for** means designed for the phone first. **Works** means everything is usable.

---

## Start

### 1. Sign in

**Job:** get in.

**Must have**
- A field for the password, with show and hide and no autofill. Below it "Sign in with GitHub", after an account is linked. The way back in for somebody who is locked out is in the docs, not on this page.
- **The link from the server** opens this page too. It asks for one click, because a preview of the link must not use it up. On a new server the setup opens next.
- **Another GitHub account:** "No access" with the name of that account, and a way to use another one.
- **"Welcome back" with your name,** only in a browser that was signed in before. The page is public, so a stranger sees "Sign in".
- **On a server from before the password:** one field for the admin secret.
- A clear message for a wrong secret, a used link, too many tries, and a server that does not answer.
- A note on the browser warning while HostForge runs on its IP address.

**Phone:** works. **Server:** ready.

### 2. Setup

**Job:** get from a new server to a live app. Show one step at a time.

**Must have**
- **Three steps with a progress row:** Address, GitHub, First app. The server knows which one is next, so the page always opens there.
- **Address:** the free sslip.io address, or your own domain. The domain path lists the two DNS records, and checks them again by itself. After the choice, the page waits until the new address answers and then opens it. You stay signed in there. A HostForge on your own computer skips this step.
- **GitHub:** what happens, what access it gets, one button. The page comes back by itself, and then asks for the repositories. Then GitHub asks once if your account may sign in here. "Not now" skips that.
- **Your name:** one field, with the name from GitHub in it. "Not now" skips that.
- **First app:** repository, branch and project name. Variables and build settings are folded away.
- **The deploy,** in the same step: the steps and the log, live. If it fails, the reason, the last lines and the button that fixes it.
- **Done:** the live link with Open and Copy, then two optional extras: database, own domain.
- "Finish later" on every step. Overview then shows the next step, with "Continue" and "End setup".
- Server checks show only when one fails, with the fix.

**Must not:** say that a push deploys by itself until GitHub can reach the server (G7).

**Phone:** works. **Server:** ready.

### 3. Overview

**Job:** what is broken, and what is running?

The title says "Welcome back" with your name, or "Overview" without one.

**Must have, in this order**
1. **Totals.** Projects, services, deploys in the last seven days, and how many services run, failed or are idle.
2. **Problems.** Failed last deploys, services that should run but do not, domains with errors, failed backups, jobs that fail, low disk, failed server checks. Each has one button that helps. Hidden when there are none.
3. **Running now.** Each running deploy with its steps. Hidden when nothing runs.
4. **Setup.** One line with the next step, until the first app is live.
5. **Recent services.** The five that you deployed or changed last: name, environment, what it does now, last deploy, address. Actions: logs, restart or start, deploy. "View all" opens Projects.
6. **Recent deployments.** The last five: service, environment, result, when, and a link to the log. "View all" opens Deployments.
7. **Server.** CPU, memory and disk now. Pick one to see its history.

**Must not:** hide a broken service because it is not a recent one. It shows under Problems.

**Empty:** no totals, and one button to deploy the first app.
**Phone:** made for. Services become a list. **Server:** works today with several requests. G3 makes it one. No chart of app visits (G4). An app that crashes shows as a problem (G14).

---

## Projects

### 4. Projects

**Job:** find a project and see if it is healthy.

**Must have**
- Name, health for each environment, last deploy, number of services and domains. Health comes from the services themselves, because the counts of the server miss a crash. An archived project has only the counts.
- Search. A filter for archived projects.
- **Two views, grid first.** In the grid each project is a folder in the theme colour. The front has the name, one status and the number of services. The list has the facts above. The browser remembers the view.
- **Actions of a project**, behind three dots in both views: Rename, Add a service, Shared variables, Archive and Delete. An archived project has Rename, Restore and Delete. Rename and Delete do the same as Project settings (9). Delete names the databases that must go first.
- "New project".

**Phone:** made for. **Server:** ready.

### 5. New project

**Job:** name it and move on.

**Must have**
- Name, and an optional description.
- After saving, go straight to "Add a service".
- A note that Production and Staging are made for you.

**Phone:** works. **Server:** ready.

### 6. Project

**Job:** see everything in one environment of this project.

**Must have**
- The environment switch.
- Services: what each does now, last deploy, address.
- Databases: what each does now, last backup, which services use it.
- "Add service", with two choices: app or database.
- Tabs: Overview, Domains, Variables, Settings. The activity of one project is a filter of Activity (21).
- An app that is not set up in this environment stays in the list, with "Set up".
- Databases that an older version deleted, with the date until which their data is kept. Hidden when there are none.

**Empty:** one button to add the first service.
**Phone:** made for. **Server:** ready.

### 7. Project domains

**Job:** see and manage every domain in this environment.

**Must have:** the same as screen 18, plus which service each domain points to.

**Phone:** works. **Server:** ready.

### 8. Project variables

**Job:** manage variables shared by every service in this environment.

**Must have:** the same as screen 17, plus a note that a service can replace a shared value.

**Phone:** works. **Server:** ready.

### 9. Project settings

**Job:** rename, archive or delete.

**Must have**
- Name and description.
- The display names of the environments.
- Archive and restore. An archived project is only hidden: its apps run, and a push still deploys them. Say so.
- Delete, with a list of what goes with it: apps, deployments, domains and variables. The server refuses while the project has a database, so name the databases that must go first.

**Phone:** works. **Server:** ready.

### 10. Add a service

**Job:** go from a repository to a first deploy with as few choices as possible.

**Must have**
- Repository with search, and branch. The GitHub account shows only when there is more than one.
- Service name, filled in from the repository.
- Automatic deploy on push, on or off.
- Variables, or paste a `.env` file.
- **Build type:** Automatic, Bun or Docker Compose, with one line that says what it does. It is always there and starts on Automatic. People choose Docker Compose themselves; HostForge never switches to it because it found a file. Only then does it read the file, and it says so when the folder has none. "Root folder" and "Compose file" are beside the choice. An empty file field means that HostForge looks for the usual names. "What will run" lists each part, where it comes from and which files it keeps, before anything runs. People choose the part with the address and its port. A database in the file gets a note that it has no backups. A file that HostForge refuses shows each line to change, with "Check again".
- **Build settings, folded away:** root folder, port, install, build and start commands, command before each deploy, health check path. Empty means "work it out".
- "Deploy" creates the service and opens the deployment.
- Clear help when GitHub is not connected, or a repository is missing from the list.

**Must not:** show service types that do not exist yet, such as cron jobs.

**Phone:** works. **Server:** ready.

### 11. Add a database

**Job:** get a private database, with a URL to copy.

**Must have**
- The project, always shown. "New project" is one of the choices and asks only for a name. With several projects, the form never picks one by itself.
- Engine: PostgreSQL, MySQL, MariaDB, MongoDB, Redis or Valkey. Then the version.
- Name, filled in from the engine, and which environments get one. It starts with the environment you came from.
- CPU and memory limits, with what the server has left. A custom size has two sliders with fixed steps.
- No form to connect an app. The database page has the internal URL to copy.
- No public address by itself. People turn on outside access later.
- Daily backups, on by default if a bucket for backups is set up.
- A review with the total CPU, memory and storage it will use.
- Progress after creating. It continues if you leave the page.

**Phone:** works. **Server:** ready.

---

## A service

Screens 12 to 19 share one header and one row of tabs: Overview, Deployments, Logs, Metrics, Variables, Domains, Jobs, Backups, Settings. Jobs is not there for Docker Compose (31). Backups is there only for an app with files (30).

**The header has:** name, environment switch, what it does now, how the last deploy ended, branch and commit, address with Copy, and the buttons Deploy, Restart, and Stop or Start.

### 12. Service

**Job:** is it fine, and what is running?

**Must have**
- The last failed deploy, if it is newer than the running version, with "See what failed".
- The running deploy with its steps, if there is one.
- For an app with Docker Compose, its parts: the address or "Private", what each one does now, and its log. A part that did its work is "Finished" and does not count.
- The latest deployments: change, result, when, and "Roll back" where it is possible.
- CPU and memory now.
- Source: repository, branch, automatic deploy.
- What to do when it has no public address.

**Empty:** never deployed, with one Deploy button.
**Phone:** made for. **Server:** ready. A deploy from before G2 has no commit message, so it shows the short commit hash.

### 13. Deployments

**Job:** find a past deployment.

**Must have**
- Result, commit, branch, what started it, when, and how long it took.
- Filters for result and what started it. Pages for older ones. They stay in the page address.
- Mark the version that is live.
- Open, redeploy, roll back.

**Phone:** works. **Server:** ready.

### 14. Deployment

**Job:** watch it, or find out why it failed. This is the most important screen.

**Its own header.** The title says how the deploy went, such as "Build failed". The commit message, service and environment are below it. The service tabs stay.

**While it runs**
- Five steps with times: Get code, Build, Start, Health check, Go live.
- The log, live. It follows the newest line until you scroll up.
- Cancel. Show "Cancelling" until it stops.
- If it waits for another deploy, say so.

**When it failed**
- The title names the step that failed.
- One line says if the previous version is still running.
- The part of the log with the error, then one button for the likely fix.
- "Deploy again". Say that deploys do not retry by themselves.

**When it worked**
- The address, with Open and Copy.
- "Roll back to this version", if it is not the live one.

**Always:** commit, branch, what started it, stack, times, and the full log with search, wrap, copy and download.

**How server steps map to the five steps**

| Step on screen | Steps the server records |
|---|---|
| Get code | `clone`, `checkout` |
| Build | `disk_check`, `railpack_build` |
| Command | `pre_deploy`. Only for a deploy with a command |
| Start | `container_start` |
| Health check | `health_check` |
| Go live | `platform_domain`, `cutover` |

**Phone:** made for. **Server:** works today. A step is saved only when it ends, so the running step is the first one without a result (G6). "Cancelling" and the reason for waiting need G5.

**Failures that need their own words**

| Code | Say | Button |
|---|---|---|
| `clone_failed`, `git_auth_prepare_failed` | HostForge could not get the code from GitHub. | Check GitHub |
| `commit_checkout_failed` | HostForge could not get this version of the code from GitHub. | Open the log |
| `invalid_root_directory` | The root folder is not a folder of the repository. | Check the root folder |
| `railpack_build_failed` | The build stopped. The error is below. | Open the log |
| `health_check_failed` | The app started but did not answer on its health path. | Check the health path |
| `pre_deploy_failed` | The command before the deploy failed. It can have changed your database before it stopped. | Open the log |
| `run_container_failed` | The app did not start. | Open the log |
| `compose_file_refused` | HostForge cannot run the Compose file. | Open the log |
| `compose_build_failed` | A part of the app was not built. | Open the log |
| `compose_start_failed` | A part of the app did not start. | Open the log |
| `compose_part_failed` | A part of the app started, but did not keep running. | Open the log |
| `app_storage_failed` | The server could not prepare the storage of the app. | Open the log |
| `database_binding_variable_conflict` | A database and a variable use the same name. | Edit variables |
| `deploy_cancelled` | You cancelled this deploy. | Deploy again |
| `low_disk_space` | There is not enough free space to build. | See server storage |
| `disk_space_check_failed` | HostForge could not check the free space. | Deploy again |
| `interrupted` | HostForge stopped before this deploy ended. | Deploy again |
| `enqueue_failed` | HostForge could not put this deploy in line. | Deploy again |

### 15. Logs

**Job:** see what the app prints right now.

**Must have**
- Live output. Pause, search, wrap, copy, download, clear.
- A note when the connection drops, and that it is trying again.
- For a stopped service, say that there is nothing to follow.
- For an app that crashes, say so and show its last lines.
- Pause keeps collecting, so nothing is lost when you continue.
- For an app with Docker Compose, all parts together, or one of them. The choice stays in the page address.

**Phone:** made for. **Server:** ready.

### 16. Metrics

**Job:** see if the service uses too much.

**Must have**
- CPU, memory, network in and network out, with a time range. The server keeps two hours. The range stays in the page address.
- The number now, next to each chart.
- "Collecting the first samples" for a new service.

**Phone:** works. **Server:** ready.

### 17. Variables

**Job:** set the values the app needs.

**Must have**
- Name, last four characters, where it comes from (service, shared or database), and when it changed.
- Add, replace, delete. Paste or import a `.env` file, with a check of every line before saving.
- Copy the names only.
- After a change: "Deploy to use the new values", with a Deploy button.

**Must not:** show a saved value.

**Phone:** works. **Server:** ready.

### 18. Domains

**Job:** put the service on an address that works.

**Must have**
- Each domain with two facts: is it routed, and does it have a certificate.
- The free address, marked as free. Say that it uses HTTP until its certificate arrives.
- Add a domain: the DNS record to create, with Copy, and a check of what DNS says now.
- For an error, the exact message and what to change.
- Edit, delete.

**Phone:** works. **Server:** ready.

### 19. Service settings

**Job:** change how it builds and runs.

**Must have**
- Name.
- Build and run: build type (Automatic, Bun or Docker Compose), root folder, Compose file, port, commands, health check path. Empty means "work it out".
- For each environment: branch, and automatic deploy.
- Storage: the folders that keep their files after a deploy, with their size in each environment. Say that a deploy then makes the app go offline for a moment, and that the Backups tab can back up the files. Removing a folder with files asks for its name.
- Connected databases, and the variable each one fills.
- The repository, which cannot be changed. Say so.
- Delete, with what goes with it.
- A note that changes apply to the next deploy, with a Deploy button.

**Phone:** works. **Server:** ready.

### 20. Database

**Job:** see that the data is safe and reachable.

It opens in place of the service page when the service is a database. Tabs: Overview, Backups, Settings. Each tab has one job, and settings are short trays with their own Save button. The settings page of today shows everything at once, and that is hard to read.

**Overview**
- What it does now. Start, stop, restart.
- One internal URL to show or copy, with the password hidden. Below it, the host, port, database name and user name.
- CPU, memory, network, storage and the last 200 log lines.
- Outside access (PostgreSQL only): one URL that you turn on, copy and turn off. Off by default. You pick the port; no config file.
  - Everyone can try to sign in, unless you list the IP addresses that may. The password and encryption are always needed.
- "Update available", when there is a tested patch version.

**Backups**
- Last backup and next backup first.
- Schedule, time zone, where they go and how long they stay.
- Back up now. Restore as a copy, or replace the current data. Delete a backup.

**Settings**
- Change the password. Say which services must deploy again.
- Apps that HostForge connected before, with Disconnect. There is no form to connect an app: people copy the internal URL.
- Delete is alone at the bottom. There is no waiting time: the space is free at once.
  - The dialog shows the space per environment, the apps that use the database, and "Make a last backup first", which is on. Without a bucket for backups it says that nothing can bring the data back. People type the name. "Stop it instead" is there too.
  - The page shows the steps: Last backup, Close outside access, Remove the database, Free the space.
  - When the last backup fails, nothing is deleted. Offer "Try again" and "Delete without a backup".
  - Databases that an older version deleted show Restore and "Delete now" until their date.

**Must not:** offer replicas, volumes, networks or start commands. HostForge manages those. To change CPU and memory later, the server needs work first.

**Phone:** Overview is made for the phone. The rest works. **Server:** ready.

---

## The rest

### 21. Activity

**Job:** what happened, and when?

**Must have**
- One list, newest first: settings changes, domain changes, backups and database work.
- Not deployments. Those have their own page, and a link to it here.
- Filters: project, service, type, result and dates. They stay in the page address.
- Each row opens the thing it is about.

**Must not:** show who did it, until there are real users.

**Phone:** made for. **Server:** ready. `GET /api/events?feed=activity` leaves out deploys and database work that only waits, and adds names.

### 22. Observability

**Job:** look back over time.

**Must have**
- **Server:** CPU, memory, disk and network history.
- **Deploys:** how long they take, how many fail, and the slowest step.
- **Requests:** requests to HostForge itself. Call them "HostForge requests", so nobody reads them as visits to their apps.
- Time range and filters in the page address.

**Phone:** works. **Server:** ready. It saves the use of the server once a minute and keeps it for 30 days. It does the same for the number of requests and their response time. Of the requests themselves it keeps the last 5,000. Visits to apps need G4.

### 23. Settings

**Job:** see and change how HostForge is set up.

One page with six tabs. The link to the documentation is at the top.

| Tab | Must have |
|---|---|
| Address | The dashboard address, your domain, DNS records and their check. A change needs a good DNS check first, and warns that old app links stop. After it, the page gives the new webhook URL and callback URL for GitHub. |
| Git providers | GitHub: connected or not, accounts, sync, disconnect. Other providers can join later. |
| Notifications | A card with a logo for each service: Slack, Discord, Telegram and email. Each has its own form. Below, the channels, each with its messages, a test, and why the last message did not arrive. No secret is shown again. |
| General | Light, dark, system and accent. Editable: memory and CPU for each app and deploys at the same time. The version. No file paths, ports or other values that you cannot change here. |
| Cleanup | The last cleanup: when, the space it freed, what it removed, the next one, and what failed. A button that cleans up at once. How often, and how much stays: app images, build cache, build logs and app logs. |
| Access | Your name, and a new password. Your GitHub account, with "Change". The browsers that are signed in, with "Sign out" for each one and for all others. How long you stay signed in. If GitHub does not know this address, what to add there. |

The config file gives a new server its first values. A value that you save on General wins from then on, without a restart.

**Phone:** works. **Server:** ready.

### 24. All databases

**Job:** see that every database runs and has a fresh backup.

**Must have**
- Name, engine, project, environment, what it does now, storage used, last backup and its schedule.
- A warning on a database with no backup schedule.
- Search, and a filter for the engine.
- "Add database" opens screen 11, which asks for the project.
- Outside access: on or off. Its settings are on the page of the database.

**Phone:** made for. **Server:** one request, `GET /api/databases`.

### 25. All domains

**Job:** find the address that does not work.

**Must have**
- Domain, service, environment, and two facts: is it routed, and does it have a certificate.
- Domains with a problem first.
- Search, and a filter for free addresses and your own.
- A row opens the domain in its service. Adding a domain happens there too.

**Phone:** works. **Server:** one request, `GET /api/domains`.

### 26. All deployments

**Job:** see what shipped across every project.

**Must have**
- Running and waiting deploys at the top.
- Service, project, environment, result, commit, what started it, when, how long it took, and a link to the log.
- Filters: project, service, environment, result, what started it, branch and dates. They stay in the page address.

**Phone:** made for. **Server:** ready.

### 27. Backups

**Job:** know that the data can come back.

**Must have**
- One list with every database, and every app that has files: last result, next run, where it goes. The files of an app have a folder icon and their size.
- Failed backups first, then everything without a schedule.
- The server time and time zone, because schedules depend on them.
- Where backups go, Cloudflare R2 and S3: add, test, edit, remove. The word is "bucket", because "Storage" is the folders of apps (29).
- A row opens the Backups tab of its database or app. Restoring happens there.
- The backups that deleted databases left. "Make a new database" asks for a name, a project and an environment.
- The backups that deleted apps left: download and delete.

**Empty:** what backups need, and one button to add a bucket.
**Phone:** works. **Server:** `GET /api/databases` and `GET /api/file-backups`.

### 28. Health

**Job:** find out what is wrong with HostForge itself.

**Must have**
- Docker, Caddy, webhooks and the other server checks, each with its state and the fix.
- Check routes and sync routes.
- Free disk space, and what uses it as far as the server knows.
- Copy a short report to paste into a bug report. It never has secrets in it.

Health owns these. Settings only links here.

**Phone:** works. **Server:** ready, but it does not measure app images and builds. The page names the Docker command that does.

### 29. Storage

**Job:** which folders keep the files of my apps, and how big are they?

**Must have**
- Every storage folder of every app: folder, app, project, and the size in each environment.
- Add a folder: choose the app, then type the folder. Say that a deploy then makes the app go offline for a moment, and that the Backups tab of the app can back up the files.
- Remove a folder. It asks for its name when it has files.
- Each app links to its settings, which show the same folders for that app (19).

**Must not:** list the volumes of databases, or any other Docker volume.

**Phone:** works. **Server:** ready. `GET /api/storage`.

### 30. App backups

**Job:** the files of this app can come back.

A tab of an app (12), only when the app has a storage folder or still has backups of one.

**Must have**
- The folders, the next backup, how big one can be, and how much space all of them can take. Say that space before the schedule is saved, because every backup is a full copy.
- "Back up now". It says that the app keeps running.
- The same schedule form as a database (20).
- Every backup: when, result with the reason in words, why it was made, size. Download, Replace files, delete.
- Replace files says which folders go back, to when, and which folders the backup does not have. People type the name of the app. HostForge backs up the files of now first.
- While a restore runs, its three steps. When it fails, why, and that nothing changed.

**Must not:** choose folders per schedule, or offer this for Docker Compose. Say that it does not work there yet.

**Phone:** works. **Server:** ready. `GET|POST|PUT /api/services/:id/file-backups/:environment`.

### 31. Scheduled jobs

**Job:** does the work that repeats get done?

A tab of an app (12), in each environment on its own.

**Must have**
- Every job: name, command, when it runs, the next run, how the last run ended, on or off, and "Run now".
- Add a job on its own page: name, command, when, time zone, time limit. "Every 5 minutes" to "Every week" need no cron knowledge.
- The page of one job: its facts, "Run now" or "Stop this run", the output of a run, the last runs to choose from, and its settings with "Delete job".
- The output is live while the job runs. After a failure it says why, such as the exit code.
- When the app is stopped, say that its jobs wait.

**Must not:** offer this for Docker Compose. Hide the tab there.

**Empty:** what a job is for, and one button to add one.
**Phone:** works. **Server:** ready. `GET|POST /api/services/:id/scheduled-jobs/:environment`.

### 32. All jobs

**Job:** what runs at fixed times on this server, and did it work?

**Must have**
- Every job of every app, with the app, project and environment, and the same facts and actions as in the app (31). Search finds a job by its name, command, app or project.
- "Add a job" asks for the app first. With one app, that app is chosen already.
- A job opens its page in the app (31).
- The next run says when the app is stopped.

**Must not:** offer Docker Compose apps.

**Empty:** what a job is for, and one button to add one.
**Phone:** works. **Server:** ready. `GET /api/scheduled-jobs`.

### Everywhere: menu, search and theme

**Must have**
- The menu from [The map](#the-map), with the server IP under the logo.
- A top bar with the server time in UTC, the search in the middle, the theme switcher and "New project".
- A count on Deployments while something runs.
- Search with `Ctrl K`: every project, service, database, setting, and the actions Deploy and Logs.
- Sign out.
- A clear message when the server does not answer, and when it is back.
- Page not found, with a way back.

---

## What the server cannot do yet

A screen never fakes these. Each gap is its own pull request.

| Gap | What is missing | Needed by |
|---|---|---|
| **G1 (done)** | A free sslip.io address for the dashboard, and finishing setup without your own domain | Setup |
| **G2 (done)** | The commit message on a deployment. The server saves the first line, up to 200 characters | Service, Deployments, Deployment |
| **G3** | One request that returns everything Overview shows | Overview |
| **G4 (later)** | Visits to your apps. Only requests to HostForge are recorded. See "Later: better analytics per service" | Overview, Observability |
| **G5** | "Cancelling", and which deploy a waiting one waits for | Deployment |
| **G6** | The start of a step. Only its end is saved | Deployment |
| **G7 (done)** | Whether GitHub can reach this server | Setup, GitHub settings |
| **G8** | The request ID in every error answer | All screens |
| **G9** | One list of events, backups and database work. Done. | Activity |
| **G10** | Short names for projects and services in addresses | All addresses |
| **G11** | The last answer of a failed health check, as data | Deployment |
| **G12** | Done: one request for every database (`GET /api/databases`) and one for every domain (`GET /api/domains`) | All databases, All domains |
| **G13 (done)** | Whether a newer HostForge version exists. The menu then shows the update command, because HostForge does not update itself | Menu |
| **G14 (done)** | Whether an app container runs right now. The service answer has `current_container.runtime`: running, crashing, stopped or missing. HostForge also looks every 30 seconds, writes a crash to Activity and can send a message | Overview, Service |

## Order of work

Each step is one pull request or a few small ones. The app works after every step.

1. **Foundation (done).** Tokens, fonts, accents, theme switcher, new parts, the parts page, the lint rule and the accent test. Add one line to `AGENTS.md` that says: read both files before any UI work. That file is not in Git, so each checkout needs it.
2. **Menu, search and Overview (done)** (screen 3). New addresses and redirects start here. The menu starts with the pages that exist today and grows with each step.
3. **Deployment and service (done)** (12 to 14, 26), with G2.
4. **The other service tabs (done)** (15 to 19).
5. ✅ **Setup and sign in** (1, 2), with G1 and G7. It still needs a run on a real server.
6. **Projects (done).** The list, New project and the project page (4 to 10).
7. **Databases, Backups and Domains (done)** (11, 20, 24, 25, 27), with G12. The database page (20), the form (11), All databases (24) and All domains (25) are done. Backups (27) is done too.
8. ✅ **Activity, Observability and Health** (21, 22, 28).
9. ✅ **Settings** (23).
10. ✅ **Clean up.** The old screens, old styles and the lint exception list are gone. The README and the website say "project" since 0.10.0.

**Still open:** more depth in light mode, which waits by choice, the look of the website, which is still the old one, and a run on a real server.

In step 1, today's screens get the new colours and fonts, but keep their layouts. Check them all after that step.

## Later: more depth in light mode

Light mode looks like a sketch board: white cards on a white page, with thin lines. The old design had a background texture, and that depth is missing now.

Show a few options first, on real pages, then build one. It does not have to be the old texture. The contrast tests in `web/src/tokens.test.ts` must still pass.

## Later: better analytics per service

Not part of the revamp, and not part of the core product today. It closes G4.

**Wanted:** the Metrics tab of an app also shows its visits, response times (p50, p95 and p99) and failed visits.

**How it can work:** visits go through Caddy and never reach HostForge. Caddy can log each visit, and HostForge can add them up per minute and per app. Save only totals, no visitor addresses or full URLs, and limit the size of the log.

## Later: more settings tabs

These are ideas. Each one becomes a tab of Settings when it works, and none is shown before that.

- **Certificates.** Caddy gets and renews certificates by itself, and Domains shows their state. This tab is useful when you can add your own certificate.
- **More Git providers**, such as GitLab, beside GitHub in the same tab.
- **More users and roles**, in the Access tab. Today a server has one owner.
- **Access tokens for scripts**, also in the Access tab. Today scripts use the admin secret.

## The sign-in (decided and built)

- **A password or GitHub.** Either one is enough, so losing one does not lock you out. The installer makes the password and prints it once. HostForge saves only a slow hash of it. Everyone who needs HostForge has a GitHub account, and with that the sign-in is one click. Decision D12 in [the architecture plan](adr-0002-operations-architecture.md) asks for GitHub too.
- **A one-time link is the way back in.** `sudo hostforge login` prints it. It works once, for 15 minutes, and signs out every other browser.
- **One owner.** The account that you link in the setup or in Settings is the only GitHub account with access.
- **The admin secret** opens a browser session only until there is a password or an account. After that it is for scripts.

GitHub sends people back only to addresses that its app knows, and HostForge cannot add one there. A new server gets this right by itself. After a change of address, and on a server from before this sign-in, you add the callback URL on GitHub once. Settings shows it.

## Ready checklist

A rebuilt screen is ready when all of these are true:

- [ ] It has everything under "Must have", and nothing from "Must not".
- [ ] Every state works: loading, empty, could not load, busy, failed.
- [ ] It uses only design system parts and tokens.
- [ ] Someone looked at it in light, in dark, in two accents, and at 390 px and 1280 px.
- [ ] It works with the keyboard alone.
- [ ] Old addresses redirect.
- [ ] Tests cover the main action and the failure state.
- [ ] `npm run lint`, `npm run test` and `npm run build` pass in `web/`.
