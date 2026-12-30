# Roadmap

What comes after 0.10.0, in the order we plan to build it. This is a plan, not a promise: the order can change, and there are no dates.

## Next

1. **Website.** Give the landing page and the docs the look of the app, with a new logo for both. This comes before any new feature.
2. **Notifications.** Get a message in Slack, Discord or email when a deploy fails or an app crashes.
3. **Storage for apps.** Files that an app saves stay after a deploy. Today only databases keep their data.

## Then

4. **Docker Compose.** Build and run an app from the `docker-compose.yml` in its repository. It comes after storage, because most Compose files need it.
5. **Popular templates (maybe).** Install a well-known app with one click. A template can be a ready-made Compose file, so this comes after Compose.
6. **Scheduled jobs.** Run a command at a fixed time, such as every night.
7. **A command before each deploy.** For example, to update the tables of a database.
8. **Preview for each pull request.** A temporary address to try a change before it merges.

## Later

- **Users and roles**, and access tokens with fewer rights than the admin secret.
- **GitLab and other Git providers.**
- **New database versions** without waiting for a HostForge release.

## Not planned

HostForge runs on one server. Running apps across a group of servers is not a goal.
