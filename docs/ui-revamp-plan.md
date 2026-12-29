# UI revamp plan

This plan lists every screen in the new HostForge UI, what it must do, and the order to build it in.
Read [design-system.md](design-system.md) first. That file says how things look. This one says what goes on each screen.

- **Who it is for:** one person who runs their own server. They know their way around a terminal.
- **What matters most:** shipping, finding out what broke, and a quick look at the state of things. Creating and configuring happen less often.
- **What this is not:** a restyle. Screens are rebuilt one at a time. Old and new live side by side until the last one is done.

## How to use this plan

1. Find the screen below. Build what its section lists, and nothing more.
2. Check its "Server" line. If it names a gap (G1 to G11), build the version that works without it.
3. Use only parts from the design system.
4. Run the [ready checklist](#ready-checklist).

If something is missing or wrong here, change this file in the same pull request.

## The map

Five places in the menu, and nothing else at the top level:

| Menu item | Question it answers |
|---|---|
| Overview | What is broken? What is running? |
| Applications | What is deployed here? |
| Activity | What happened, and when? |
| Observability | How is it doing over time? |
| Settings | How is HostForge set up? |

An application has environments. An environment has services and databases. A service has deployments.
Production and Staging are a switch at the top of the page, not separate pages.

### Addresses

`:app`, `:env` and `:svc` are IDs for now, because the server has no short names for applications and services (G10).

| New address | Screen | Replaces |
|---|---|---|
| `/login` | 1 Sign in | same |
| `/setup` | 2 Setup | `/onboarding` |
| `/` | 3 Overview | same |
| `/apps` | 4 Applications | `/applications` |
| `/apps/new` | 5 New application | `/applications/new` |
| `/apps/:app/:env` | 6 Application | `/applications/:id`, `.../services` |
| `/apps/:app/:env/domains` | 7 Application domains | `/applications/:id/domains` |
| `/apps/:app/:env/variables` | 8 Application variables | `/applications/:id/environment` |
| `/apps/:app/:env/settings` | 9 Application settings | `/applications/:id/settings` |
| `/apps/:app/:env/new` | 10 Add a service | `.../services/new` |
| `/apps/:app/:env/new/database` | 11 Add a database | `.../services/new` |
| `/apps/:app/:env/:svc` | 12 Service, or 20 Database | `.../services/:id` |
| `/apps/:app/:env/:svc/deployments` | 13 Deployments | `.../deployments` |
| `/apps/:app/:env/:svc/deployments/:dep` | 14 Deployment | `/deployments/:id` |
| `/apps/:app/:env/:svc/logs` | 15 Logs | `.../logs` |
| `/apps/:app/:env/:svc/metrics` | 16 Metrics | `.../metrics` |
| `/apps/:app/:env/:svc/variables` | 17 Variables | `.../environment` |
| `/apps/:app/:env/:svc/domains` | 18 Domains | `.../domains` |
| `/apps/:app/:env/:svc/settings` | 19 Service settings | `.../settings` |
| `/activity` | 21 Activity | `/deployments`, `/applications/:id/activity` |
| `/observability` | 22 Observability | same |
| `/settings` | 23 Settings | `/settings`, `/status` |

Old addresses redirect to the new ones. `/apps/:app` goes to its production environment.
`/docs` goes away, and Settings links to the documentation site.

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
- One field for the access token, with show and hide.
- Where to find the token, in one line. Never print the token.
- A clear message for a wrong token, for too many tries, and for a server that does not answer.
- A note on the browser warning while HostForge runs on its IP address.

**Phone:** works. **Server:** ready.

### 2. Setup

**Job:** get from a new server to a live app. Show one step at a time.

**Must have**
- **Step 1, Address:** the free sslip.io address, or your own domain. The domain path lists the two DNS records, checks them and shows what it found.
- **Step 2, GitHub:** create the GitHub App, then choose repositories. Say what access it gets. Come back to this step by itself.
- **Step 3, Repository:** pick a repository, name and branch. Variables are optional. Build settings are folded away.
- **Step 4, Deploy:** the steps and the log, live. If it fails, the error and the fix show here.
- **Done:** the live link with Open and Copy, then two optional extras: own domain, database.
- "Finish later" on every step. Setup opens again where it stopped.
- Server checks show only when one fails, with the fix.

**Must not:** say that a push deploys by itself until GitHub can reach the server (G7).

**Phone:** works. **Server:** needs G1. Without it, step 1 offers only your own domain or "skip for now".

### 3. Overview

**Job:** what is broken, and what is running?

**Must have, in this order**
1. **Problems.** Failed last deploys, services that should run but do not, domains with errors, failed backups, low disk, failed server checks. Each has one button that helps. Hidden when there are none.
2. **Running now.** Each running deploy with its steps. Hidden when nothing runs.
3. **All services.** Name, environment, what it does now, last deploy, address. Actions: logs, restart or start, deploy.
4. **Server.** CPU, memory and disk now, with CPU history.
5. **Setup.** One line with "Continue setup", until it is done.

**Must not:** show totals nobody acts on, such as "12 applications".

**Empty:** one button to deploy the first app.
**Phone:** made for. Services become a list. **Server:** works today with several requests. G3 makes it one. No chart of app visits (G4).

---

## Applications

### 4. Applications

**Job:** find an application and see if it is healthy.

**Must have**
- Name, health for each environment, last deploy, number of services and domains.
- Search. A filter for archived applications.
- "New application".

**Phone:** made for. **Server:** ready.

### 5. New application

**Job:** name it and move on.

**Must have**
- Name, and an optional description.
- After saving, go straight to "Add a service".
- A note that Production and Staging are made for you.

**Phone:** works. **Server:** ready.

### 6. Application

**Job:** see everything in one environment of this application.

**Must have**
- The environment switch.
- Services: what each does now, last deploy, address.
- Databases: what each does now, last backup, which services use it.
- "Add", with two choices: service or database.
- Tabs: Overview, Domains, Variables, Settings.

**Empty:** one button to add the first service.
**Phone:** made for. **Server:** ready.

### 7. Application domains

**Job:** see and manage every domain in this environment.

**Must have:** the same as screen 18, plus which service each domain points to.

**Phone:** works. **Server:** ready.

### 8. Application variables

**Job:** manage variables shared by every service in this environment.

**Must have:** the same as screen 17, plus a note that a service can replace a shared value.

**Phone:** works. **Server:** ready.

### 9. Application settings

**Job:** rename, archive or delete.

**Must have**
- Name and description.
- The display names of the environments.
- Archive and restore.
- Delete, with a list of what goes with it: services, databases, deployments, domains and variables.

**Phone:** works. **Server:** ready.

### 10. Add a service

**Job:** go from a repository to a first deploy with as few choices as possible.

**Must have**
- GitHub account, repository with search, and branch.
- Service name, filled in from the repository.
- Automatic deploy on push, on or off.
- Variables, or paste a `.env` file.
- **Build settings, folded away:** root folder, runtime, port, install, build and start commands, health check path. Empty means "work it out".
- "Deploy" creates the service and opens the deployment.
- Clear help when GitHub is not connected, or a repository is missing from the list.

**Must not:** show service types that do not exist yet, such as cron jobs.

**Phone:** works. **Server:** ready.

### 11. Add a database

**Job:** get a private database, connected to an app.

**Must have**
- Engine: PostgreSQL, MySQL, MariaDB, MongoDB, Redis or Valkey. Then the version.
- Name, and which environments get one.
- CPU and memory limits, with the server's limit shown.
- Which services connect to it, and the variable name. Warn when that name is taken.
- Daily backups, if backup storage is set up.
- A review with the total CPU, memory and storage it will use.
- Progress after creating. It continues if you leave the page.

**Phone:** works. **Server:** ready.

---

## A service

Screens 12 to 19 share one header and one row of tabs: Overview, Deployments, Logs, Metrics, Variables, Domains, Settings.

**The header has:** name, environment switch, what it does now, how the last deploy ended, branch and commit, address with Copy, and the buttons Deploy, Restart, and Stop or Start.

### 12. Service

**Job:** is it fine, and what is running?

**Must have**
- The last failed deploy, if it is newer than the running version, with "See what failed".
- The running deploy with its steps, if there is one.
- The latest deployments: change, result, when, and "Roll back" where it is possible.
- CPU and memory now.
- Source: repository, branch, automatic deploy.
- What to do when it has no public address.

**Empty:** never deployed, with one Deploy button.
**Phone:** made for. **Server:** ready. Commit messages need G2. Until then, show the short commit hash.

### 13. Deployments

**Job:** find a past deployment.

**Must have**
- Result, commit, branch, what started it, when, and how long it took.
- Filters for result and what started it. Pages for older ones.
- Mark the version that is live.
- Open, redeploy, roll back.

**Phone:** works. **Server:** ready. G2 adds commit messages.

### 14. Deployment

**Job:** watch it, or find out why it failed. This is the most important screen.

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
| Start | `container_start` |
| Health check | `health_check` |
| Go live | `platform_domain`, `cutover` |

**Phone:** made for. **Server:** works today. A step is saved only when it ends, so the running step is the first one without a result (G6). "Cancelling" and the reason for waiting need G5.

**Failures that need their own words**

| Code | Say | Button |
|---|---|---|
| `clone_failed`, `git_auth_prepare_failed` | HostForge could not get the code from GitHub. | Check GitHub |
| `railpack_build_failed` | The build stopped. The error is below. | Open the log |
| `health_check_failed` | The app started but did not answer on its health path. | Check the health path |
| `run_container_failed` | The app did not start. | Open the log |
| `database_binding_variable_conflict` | A database and a variable use the same name. | Edit variables |
| `deploy_cancelled` | You cancelled this deploy. | Deploy again |
| `low_disk_space` | There is not enough free space to build. | See server storage |
| `disk_space_check_failed` | HostForge could not check the free space. | Deploy again |

### 15. Logs

**Job:** see what the app prints right now.

**Must have**
- Live output. Pause, search, wrap, copy, download, clear.
- A note when the connection drops, and that it is trying again.
- For a stopped service, say that there is nothing to follow.

**Phone:** made for. **Server:** ready.

### 16. Metrics

**Job:** see if the service uses too much.

**Must have**
- CPU, memory, network in and network out, with a time range.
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
- Build and run: root folder, runtime, port, commands, health check path. Empty means "work it out".
- For each environment: branch, and automatic deploy.
- Connected databases, and the variable each one fills.
- The repository, which cannot be changed. Say so.
- Delete, with what goes with it.
- A note that changes apply to the next deploy, with a Deploy button.

**Phone:** works. **Server:** ready.

### 20. Database

**Job:** see that the data is safe and reachable.

It opens in place of the service page when the service is a database. Tabs: Overview, Backups, Outside access, Settings.

**Overview**
- What it does now. Start, stop, restart.
- Private host, port, database name and user name.
- CPU, memory, network, storage and the last 200 log lines.
- Which services use it.
- "Update available", when there is a tested patch version.

**Backups**
- Last backup and next backup first.
- Schedule, time zone, where they go and how long they stay.
- Back up now. Restore as a copy, or replace the current data. Delete a backup.

**Outside access** (PostgreSQL only)
- Off by default. Say what turning it on means.
- Named connections: permission, allowed addresses, expiry.
- Turn off, turn on, change the password with a grace period, remove.
- Open to the whole internet needs a typed confirmation.

**Settings**
- Change the password. Say which services must deploy again.
- Connections to services.
- Delete keeps the data for seven days. Offer Restore during that time, and "Delete for good".

**Phone:** Overview is made for the phone. The rest works. **Server:** ready.

---

## The rest

### 21. Activity

**Job:** what happened, and when?

**Must have**
- One list, newest first: deployments, backups, database work and changes.
- Filters: application, service, type, result and dates. They stay in the page address.
- Each row opens the thing it is about.
- Work that runs now stays at the top.

**Must not:** show who did it, until there are real users.

**Phone:** made for. **Server:** works for deployments and events today. G9 puts everything in one list.

### 22. Observability

**Job:** look back over time.

**Must have**
- **Server:** CPU, memory, disk and network history.
- **Deploys:** how long they take, how many fail, and the slowest step.
- **Requests:** requests to HostForge itself. Call them "HostForge requests", so nobody reads them as visits to their apps.
- Time range and filters in the page address.

**Phone:** works. **Server:** ready. Visits to apps need G4.

### 23. Settings

**Job:** see and change how HostForge is set up.

One page with a short list on the left. On a phone, the list comes first.

| Section | Must have |
|---|---|
| Address | The dashboard address, your domain, DNS records and their check. Warn that changing it stops old app links. |
| GitHub | Connected or not, accounts, sync, disconnect. |
| Backup storage | Cloudflare R2 and S3 places: add, test, edit, remove. |
| Database access | The PostgreSQL gateway: state, certificate, turn on, remove. |
| Server health | Docker, Caddy and webhook checks, with the fix for each problem. Check routes and sync routes. |
| Server details | Version, addresses, ports, folders, sizes, limits and session times. Read only. |
| Look | Light, dark, system and accent. |
| Help | Link to the documentation. |

**Phone:** works. **Server:** ready.

### Everywhere: menu, search and theme

**Must have**
- The menu with five items, the server name and server health.
- A count on Activity while something runs.
- Search with `Ctrl K`: every application, service, database, setting, and the actions Deploy and Logs.
- The theme switcher, and Sign out.
- A clear message when the server does not answer, and when it is back.
- Page not found, with a way back.

---

## What the server cannot do yet

A screen never fakes these. Each gap is its own pull request.

| Gap | What is missing | Needed by |
|---|---|---|
| **G1** | A free sslip.io address for the dashboard, and finishing setup without your own domain | Setup |
| **G2** | The commit message on a deployment | Service, Deployments, Deployment |
| **G3** | One request that returns everything Overview shows | Overview |
| **G4** | Visits to your apps. Only requests to HostForge are recorded | Overview, Observability |
| **G5** | "Cancelling", and which deploy a waiting one waits for | Deployment |
| **G6** | The start of a step. Only its end is saved | Deployment |
| **G7** | Whether GitHub can reach this server | Setup, GitHub settings |
| **G8** | The request ID in every error answer | All screens |
| **G9** | One list of deployments, events and database work | Activity |
| **G10** | Short names for applications and services in addresses | All addresses |
| **G11** | The last answer of a failed health check, as data | Deployment |

G1 and G2 come first. They change what people see on day one.

## Order of work

Each step is one pull request or a few small ones. The app works after every step.

1. **Foundation.** Tokens, fonts, accents, theme switcher, new parts, the parts page, the lint rule and the accent test. Add one line to `AGENTS.md` that says: read both files before any UI work. That file is not in Git, so each checkout needs it.
2. **Menu, search and Overview** (screen 3). New addresses and redirects start here.
3. **Deployment and service** (12 to 14), with G2.
4. **The other service tabs** (15 to 19).
5. **Setup and sign in** (1, 2), with G1 and G7.
6. **Applications** (4 to 10).
7. **Databases** (11, 20).
8. **Activity and Observability** (21, 22).
9. **Settings** (23).
10. **Clean up.** Delete old screens, old styles and the lint exception list.

In step 1, today's screens get the new colours and fonts, but keep their layouts. Check them all after that step: they use the accent for main buttons, and the new system does not.

## Ready checklist

A rebuilt screen is ready when all of these are true:

- [ ] It has everything under "Must have", and nothing from "Must not".
- [ ] Every state works: loading, empty, could not load, busy, failed.
- [ ] It uses only design system parts and tokens, and its file is off the lint exception list.
- [ ] Someone looked at it in light, in dark, in two accents, and at 390 px and 1280 px.
- [ ] It works with the keyboard alone.
- [ ] Old addresses redirect.
- [ ] Tests cover the main action and the failure state.
- [ ] `npm run lint`, `npm run test` and `npm run build` pass in `web/`.
