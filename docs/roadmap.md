# Roadmap

What comes after 0.10.0, in the order we plan to build it. This is a plan, not a promise: the order can change, and there are no dates.

## Next

1. **Docker Compose.** Build and run an app from the `docker-compose.yml` in its repository.

## Then

2. **Popular templates (maybe).** Install a well-known app with one click. A template can be a ready-made Compose file, so this comes after Compose.
3. **Scheduled jobs.** Run a command at a fixed time, such as every night.
4. **A command before each deploy.** For example, to update the tables of a database.
5. **Preview for each pull request.** A temporary address to try a change before it merges.

## Later

- **Backups of stored files.** Today only databases have backups.
- **Users and roles**, and access tokens with fewer rights than the admin secret.
- **GitLab and other Git providers.**
- **New database versions** without waiting for a HostForge release.

## Not planned

HostForge runs on one server. Running apps across a group of servers is not a goal.
