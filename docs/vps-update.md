# Updating HostForge on the VPS

This runbook expects a server that the installer set up:

- Install tree: `/opt/hostforge`
- Service: `hostforge-server.service`
- HostForge listener: `127.0.0.1:8080` behind Caddy
- `hostforge.example.com` stands for the address of your dashboard

## Update to the latest release

The menu of HostForge shows "Update available" when a newer release exists. Run this on the server:

```bash
sudo hostforge update
```

A server that still runs v0.9.8 or older does not have this command. Run the script behind it once:

```bash
cd /opt/hostforge
sudo ./scripts/vps-update-and-smoke.sh
```

This downloads the latest published release — a checksum-verified prebuilt binary and UI — installs it, restarts the service, and smoke-tests the result. Nothing is compiled on the VPS.

To install a specific release rather than the latest:

```bash
HOSTFORGE_VERSION=v0.10.0 ./scripts/vps-update-and-smoke.sh
```

The helper reads the platform domain saved during onboarding through the local authenticated HostForge API. `HF_SERVER_URL` is only needed as an override when onboarding is incomplete or when the smoke test must target a different public origin:

```bash
HF_SERVER_URL="https://alternate-hostforge.example.com" ./scripts/vps-update-and-smoke.sh
```

The helper:

1. Records the running version from `/api/version` first, and prints it on every failure path as the rollback target.
2. Resolves the release to install — `HOSTFORGE_VERSION` if set, otherwise the latest published tag.
3. Downloads that release's tree beside `/opt/hostforge` and swaps it in only once it is complete, so a failed download leaves the working install untouched.
4. Installs the prebuilt binary and UI, verifying the published SHA-256 before anything is moved into place.
5. Reads the management token from `/etc/hostforge/hostforge.env` without printing it and waits for the local authenticated API.
6. Uses the platform domain saved during onboarding unless `HF_SERVER_URL` explicitly overrides it, then waits for the public HTTPS origin.
7. Runs the authenticated v2 API smoke, including array contracts, legacy-route absence, logout, and post-logout `401`.

`install.sh` keeps the existing `/etc/hostforge/hostforge.env` file. Do not run `bootstrap-ubuntu.sh` for routine updates; it is only for first-time VPS provisioning.

## Update from 0.9.8 to 0.10.0

Before you start:

1. Read "Before you update" in the [changelog](../CHANGELOG.md). An app that does not name its Node.js version moves from 22 to 26 on its next deploy.
2. Let running deploys and backups finish.
3. Keep a copy of `/etc/hostforge/hostforge.env` somewhere else. It has the encryption key.

Then run the update:

```bash
cd /opt/hostforge
sudo ./scripts/vps-update-and-smoke.sh
```

Your apps keep running. HostForge copies its database before it changes it, to a file such as `/var/lib/hostforge/hostforge.db.pre-migration-20261231T120000Z.snapshot`.

After the update:

1. Open the dashboard and sign in with the admin secret that you have now. Then set a password or link GitHub in Settings > Access.
2. Run `sudo ufw allow 80/tcp`, so that the free addresses work.
3. Deploy one app and open its address.

### Go back to 0.9.8

0.9.8 cannot read the new database, so install it and put the copy back. Everything that you changed in HostForge after the update is lost.

```bash
cd /opt/hostforge
sudo HOSTFORGE_VERSION=v0.9.8 ./scripts/install.sh --with-systemd --download-release
sudo sh -c 'ls -t /var/lib/hostforge/hostforge.db.pre-migration-*.snapshot'
```

The first file of that list is the newest copy. Use its name here:

```bash
sudo HF_CONFIRM_CONTROL_PLANE_RESTORE=RESTORE ./scripts/control-plane-restore.sh /var/lib/hostforge/hostforge.db.pre-migration-20261231T120000Z.snapshot
```

## Update to unreleased code

To test a branch on the VPS, the install tree must be a git checkout — that is what `bootstrap-ubuntu.sh --from-source` produces. Then:

```bash
cd /opt/hostforge
HF_FROM_SOURCE=1 ./scripts/vps-update-and-smoke.sh
```

This pulls `main` with `--ff-only`, refuses to continue if tracked files were modified on the VPS, and builds from source. It requires git, Go, and Node on the host, which only `--from-source` installs.

## One-time Caddy layout migration

The HTTPS provisioning fix requires the control-plane route to live in a HostForge-managed snippet instead of the root-owned `/etc/caddy/Caddyfile`. During the update, the installer:

1. Adds the `hostforge` service user to the `caddy` group.
2. Creates or repairs the setgid Caddy snippet directory and group-readable files.
3. Moves the existing bootstrap or platform route into `/etc/caddy/hostforge.d/control-plane.caddy`.
4. Keeps generated deployment routes in `/etc/caddy/hostforge.d/routes.caddy`.
5. Replaces a recognized HostForge-owned root Caddyfile with imports for both snippets.
6. Validates and reloads Caddy before accepting the migration.
7. Saves the original root config as `/etc/caddy/Caddyfile.hostforge-before-managed-imports`.

This migration is idempotent and runs from `install.sh --with-systemd`, including when using `vps-update-and-smoke.sh`. It lets the unprivileged `hostforge-server` register or change the platform domain without writing the root Caddyfile.

After the update, verify the migrated layout:

```bash
id hostforge
ls -ld /etc/caddy/hostforge.d
ls -l /etc/caddy/hostforge.d/control-plane.caddy /etc/caddy/hostforge.d/routes.caddy
cat /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile
systemctl is-active caddy hostforge-server
```

The `hostforge` user should include the `caddy` group. The root Caddyfile should import both managed snippets, and both services should report `active`.

Once those checks pass, return to `https://hostforge.example.com/`, hard-refresh with `Ctrl+Shift+R`, and retry **Verify and register domain**. Successful registration replaces the bootstrap IP route in `control-plane.caddy` with the permanent `hostforge.example.com` route. Generated deployment URLs continue to use `routes.caddy`.

If an older checkout stops with `scripts/migrate-caddy-layout.sh: Permission denied`, the update has not restarted HostForge. Run the migration through Bash, finish the installation, and restart the service:

```bash
cd /opt/hostforge &&
bash ./scripts/migrate-caddy-layout.sh &&
./scripts/install.sh --with-systemd &&
systemctl restart hostforge-server &&
systemctl --no-pager --full status hostforge-server
```

The installer invokes the migration through Bash in current releases, so the script does not depend on the executable bit being preserved by Git.

### Custom Caddyfile

The installer does not rewrite an unrecognized or operator-customized Caddyfile. If it prints a migration warning:

1. Move the existing HostForge control-plane site block from the root Caddyfile into `/etc/caddy/hostforge.d/control-plane.caddy`.
2. Preserve every unrelated custom directive and site block.
3. Add these imports to the root Caddyfile:

```caddyfile
import /etc/caddy/hostforge.d/control-plane.caddy
import /etc/caddy/hostforge.d/routes.caddy
```

The control-plane snippet should contain:

```caddyfile
https://hostforge.example.com {
    tls
    reverse_proxy 127.0.0.1:8080
}
```

Do not leave a duplicate `hostforge.example.com` site block in the root Caddyfile. After editing both files, run:

```bash
usermod -aG caddy hostforge
install -d -m 2770 -o root -g caddy /etc/caddy/hostforge.d
test -f /etc/caddy/hostforge.d/control-plane.caddy
touch /etc/caddy/hostforge.d/routes.caddy
chown root:caddy /etc/caddy/hostforge.d/control-plane.caddy /etc/caddy/hostforge.d/routes.caddy
chmod 0640 /etc/caddy/hostforge.d/control-plane.caddy /etc/caddy/hostforge.d/routes.caddy
caddy validate --config /etc/caddy/Caddyfile
systemctl reload caddy
systemctl restart hostforge-server
```

For a manual update, without the smoke tests, keep every command connected with `&&` so execution stops after the first failure:

```bash
cd /opt/hostforge &&
./scripts/install.sh --with-systemd --download-release &&
systemctl restart hostforge-server &&
systemctl --no-pager --full status hostforge-server
```

That installs the latest release into the existing tree. Set `HOSTFORGE_VERSION=vX.Y.Z` to choose a different one.

After either path, hard-refresh the dashboard with `Ctrl+Shift+R`.

## One-time BuildKit cache volume fix

Servers bootstrapped with an older `bootstrap-ubuntu.sh` run a `buildkitd` service that abandons its build cache in a new anonymous Docker volume on every restart. The update helper does not change that service. Fix it once by hand, while no deploy is running:

```bash
unit=/etc/systemd/system/buildkitd.service
if ! grep -q hostforge-buildkit "$unit"; then
  sed -i \
    -e 's|docker rm -f buildkitd|docker rm -fv buildkitd|' \
    -e 's|-v /run/buildkit:/run/buildkit |&-v hostforge-buildkit:/var/lib/buildkit |' \
    -e '/^ExecStart=/s|$| --oci-worker-gc-keepstorage 2000,15000,20000|' \
    "$unit"
  systemctl daemon-reload
  systemctl restart buildkitd
fi
```

The first build afterwards starts with an empty cache. The cache then survives restarts in the `hostforge-buildkit` volume. BuildKit trims it to about 20 GB, and further, down to 2 GB, when less than 15 GB of disk is free.

List the volumes abandoned by earlier restarts. This prints only unused volumes that contain a BuildKit state directory:

```bash
for v in $(docker volume ls -qf dangling=true); do
  if [ -d "/var/lib/docker/volumes/$v/_data/runc-overlayfs" ]; then echo "$v"; fi
done
```

Check the list, then delete those volumes with `docker volume rm <name>`. Deleting a volume cannot be undone.

If builds fail because the cache is damaged, reset it. The next build is slower:

```bash
systemctl stop buildkitd
docker rm -fv buildkitd
docker volume rm hostforge-buildkit
systemctl start buildkitd
```

## Database-services upgrade and restore drill

Before restarting into a release that adds database migrations, copy the SQLite database and confirm the encryption key remains present:

```bash
install -m 0600 -o root -g root /var/lib/hostforge/hostforge.db "/var/lib/hostforge/hostforge.db.pre-database-services.$(date +%Y%m%d%H%M%S)"
grep -q '^HOSTFORGE_ENV_ENCRYPTION_KEY=' /etc/hostforge/hostforge.env
grep -q '^HOSTFORGE_DATABASE_MIN_FREE_DISK_BYTES=' /etc/hostforge/hostforge.env || printf '%s\n' 'HOSTFORGE_DATABASE_MIN_FREE_DISK_BYTES=5368709120' >> /etc/hostforge/hostforge.env
grep -q '^HOSTFORGE_DATABASE_OPERATION_CONCURRENCY=' /etc/hostforge/hostforge.env || printf '%s\n' 'HOSTFORGE_DATABASE_OPERATION_CONCURRENCY=1' >> /etc/hostforge/hostforge.env
grep -q '^HOSTFORGE_DEPLOY_CONCURRENCY=' /etc/hostforge/hostforge.env || printf '%s\n' 'HOSTFORGE_DEPLOY_CONCURRENCY=2' >> /etc/hostforge/hostforge.env
grep -q '^HOSTFORGE_DATABASE_TRANSFER_MAX_PER_HOUR=' /etc/hostforge/hostforge.env || printf '%s\n' 'HOSTFORGE_DATABASE_TRANSFER_MAX_PER_HOUR=60' >> /etc/hostforge/hostforge.env
```

Run the read-only capacity and exposure audit before provisioning, and again after each engine is added:

```bash
cd /opt/hostforge
bash ./scripts/database-services-vps-audit.sh
```

The audit fails when Docker storage is below the configured reserve, a managed database publishes a host port, or a managed database lacks CPU or memory enforcement. It reports allocated bytes for every labelled HostForge database volume and their combined total, plus Docker image/volume usage, private environment networks, and any standard database ports listening on the host. Run it as root when possible so the volume mountpoints can be measured; inaccessible mountpoints are reported as `unavailable` without weakening the exposure and resource-limit checks. The listener list is diagnostic because the VPS may contain an independently managed database; HostForge ownership and port-publication checks remain label-scoped.

For the complete six-engine drill, start with at least 15 GiB free in Docker storage and preferably 20 GiB. Image layers are shared, so `docker system df -v` on the target host is authoritative; do not estimate total usage by adding every image's virtual size. Running every engine concurrently also requires enough memory for their configured limits plus Docker, HostForge, BuildKit, Caddy, and the operating system.

As a planning allowance, reserve roughly 4–7 GiB for the six initial engine images and freshly initialized staging volumes, in addition to HostForge's 5 GiB safety floor. This is deliberately conservative rather than a quota: real database rows, indexes, temporary files, retained seven-day volumes, Docker build cache, and old image digests determine ongoing usage. Remote backups stream to R2/S3 and are not retained as a second full local archive. Use the audit output before and after each engine to record the actual delta on this VPS.

The default Development presets total 4.5 GiB of enforceable database memory across all six engines. Prefer an 8 GiB or larger VPS for the simultaneous acceptance matrix; on a smaller host, provision and verify engines sequentially and stop completed instances before starting the next one, while still completing the restart and persistence checks for each.

After update, provision one disposable instance of each enabled engine and verify the pinned image, private network, health, CPU/memory limits, and observed volume usage. Connect R2 or S3, create a manual backup, restore it as a new service, and verify known data before testing replace-current. Replace-current must show a successful safety backup and must restart bound application containers.

When a later release changes only a digest within the same catalog version, open the database instance and run the patch-upgrade preflight. It must refuse an unhealthy instance or one without a successful backup from the previous 24 hours. After a qualifying backup, verify the upgrade reuses the same volume, alias, engine version, and limits. A deliberately failing candidate must recreate the previous digest and return the database to healthy state.

Rollback the server binary only after stopping `hostforge-server`; restore the pre-upgrade SQLite copy only when the newer process cannot be recovered. Never remove a `hostforge-db-*` volume as part of application rollback. Keep remote backup objects and the encryption key so a fresh HostForge install can recreate an isolated service and restore the logical backup.

## If the update fails

Check the service logs first:

```bash
systemctl status hostforge-server --no-pager
journalctl -u hostforge-server -n 200 --no-pager
journalctl -u caddy -n 200 --no-pager
```

If the Caddy migration fails, the script leaves the existing root config in place or restores it after a failed reload. Inspect the validation error before retrying:

```bash
caddy validate --config /etc/caddy/Caddyfile
systemctl status caddy --no-pager
```

If the migrated layout must be reverted manually, restore the one-time backup and reload Caddy:

```bash
cp -a /etc/caddy/Caddyfile.hostforge-before-managed-imports /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile
systemctl reload caddy
systemctl restart hostforge-server
```

## Rolling back

Rolling back is the same operation aimed at the older release. The update helper prints the version it started from on every failure path; reinstall that:

```bash
cd /opt/hostforge
HOSTFORGE_VERSION=v0.8.0 ./scripts/vps-update-and-smoke.sh
```

If the helper itself cannot run, install the older release directly and restart:

```bash
cd /opt/hostforge
HOSTFORGE_VERSION=v0.8.0 ./scripts/install.sh --with-systemd --download-release
systemctl restart hostforge-server
```

Confirm which version is actually serving afterwards, rather than assuming:

```bash
curl -s http://127.0.0.1:8080/api/version
```

Published releases are listed at <https://github.com/furious-fury/HostForge/releases>.

A rollback moves the binary and UI backwards; it does not migrate the database backwards. If the newer version applied a migration, restore the pre-migration snapshot as well — see the database-services drill above and `scripts/control-plane-restore.sh`. The server refuses to start against a database newer than the binary rather than running against a schema it does not understand.

### Rolling back a source install

For a checkout (`HF_FROM_SOURCE=1`), return it to the previous commit, rebuild, and restart:

```bash
cd /opt/hostforge
git log --oneline -5
git checkout <previous-good-commit>
./scripts/install.sh --with-systemd
systemctl restart hostforge-server
```

Switch back to `main` before applying a later fixed release.
