#!/usr/bin/env bash
# Remove a HostForge installation made by scripts/install.sh --with-systemd
# or scripts/bootstrap-ubuntu.sh, for a clean re-install on the same host.
# Counterpart to install.sh; every step is best-effort so re-running after
# an interruption is safe.
#
# Does NOT touch Docker, Node, Caddy, fail2ban, or other packages
# bootstrap-ubuntu.sh installs -- those are shared system packages. This only
# removes what is specifically HostForge's: that includes the containers of
# deployed applications and databases, but never a volume with the data of a
# database or an app.
#
# Usage:
#   sudo HF_CONFIRM_UNINSTALL=UNINSTALL ./scripts/uninstall.sh
#   sudo ./scripts/uninstall.sh --yes [--keep-data] [--keep-user]
#
# --keep-data   Leave everything a later install needs to carry on: the data
#               directory (sqlite database, worktrees, build artifacts and
#               deploy logs), /etc/hostforge with the key that decrypts it,
#               the hostforge user that owns it, and the application and
#               database containers, which keep running.
# --keep-user   Leave the hostforge system user/group in place.
set -uo pipefail

DATA_DIR="${HF_DATA_DIR:-/var/lib/hostforge}"
PREFIX="${HF_PREFIX:-/usr/local}"
INSTALL_DIR="${HF_INSTALL_DIR:-/opt/hostforge}"

# This script rm -rf's the directories named above, and two of them can be
# pointed anywhere by an environment variable. A typo or an unset variable
# upstream should not be able to take out something else -- refuse anything
# that is not clearly a dedicated HostForge directory.
#
# Deliberately duplicated in vps-update-and-smoke.sh rather than shared
# through scripts/lib: an uninstaller is what you reach for when the install
# is already broken, and it should not depend on the tree being intact.
assert_removable_dir() {
  local dir="$1" name="$2" trimmed
  case "${dir}" in
    /*) ;;
    *)
      echo "error: ${name} must be an absolute path, got '${dir}'" >&2
      exit 2
      ;;
  esac
  case "${dir}" in
    *//*|*/./*|*/../*|*/..)
      echo "error: ${name} must be a normalised path, got '${dir}'" >&2
      exit 2
      ;;
  esac
  trimmed="${dir%/}"
  # At least two components: /opt/hostforge passes, /opt does not.
  case "${trimmed#/}" in
    */*) ;;
    *)
      echo "error: ${name} is too close to the filesystem root to delete: '${dir}'" >&2
      exit 2
      ;;
  esac
  case "${trimmed}" in
    /usr/bin|/usr/lib|/usr/local|/usr/sbin|/usr/share|/var/lib|/var/log|/etc/caddy|/home/*/|/root/*/)
      echo "error: ${name} names a shared system directory, refusing to delete: '${dir}'" >&2
      exit 2
      ;;
  esac
}
assert_removable_dir "${INSTALL_DIR}" HF_INSTALL_DIR
assert_removable_dir "${DATA_DIR}" HF_DATA_DIR
CONFIRM="${HF_CONFIRM_UNINSTALL:-}"
KEEP_DATA=0
KEEP_USER=0

for arg in "$@"; do
  case "$arg" in
    --yes|-y) CONFIRM="UNINSTALL" ;;
    # The kept files belong to the user, so it has to stay with them.
    --keep-data) KEEP_DATA=1; KEEP_USER=1 ;;
    --keep-user) KEEP_USER=1 ;;
    -h|--help)
      sed -n '1,23p' "$0" | sed -n '/^# /s/^# //p'
      exit 0
      ;;
    *)
      echo "unknown option: $arg" >&2
      exit 2
      ;;
  esac
done

if [[ "$(id -u)" -ne 0 ]]; then
  echo "error: run as root (for example: sudo $0 --yes)" >&2
  exit 1
fi
if [[ "${CONFIRM}" != "UNINSTALL" ]]; then
  echo "error: this stops HostForge and deletes its systemd units and, unless --keep-data, ${DATA_DIR}, /etc/hostforge, and the containers of every deployed application and database." >&2
  echo "rerun with --yes, or HF_CONFIRM_UNINSTALL=UNINSTALL $0" >&2
  exit 1
fi

echo "==> Stopping HostForge"
systemctl stop hostforge-server 2>/dev/null || true
systemctl disable hostforge-server 2>/dev/null || true
rm -f /etc/systemd/system/hostforge-server.service

systemctl disable --now hostforge-block-metadata 2>/dev/null || true
rm -f /etc/systemd/system/hostforge-block-metadata.service

echo "==> Stopping the BuildKit daemon (bootstrap-ubuntu.sh)"
systemctl stop buildkitd 2>/dev/null || true
systemctl disable buildkitd 2>/dev/null || true
rm -f /etc/systemd/system/buildkitd.service
# -v also drops the anonymous cache volume of units written before the cache
# had a named one. The cache is rebuildable, so --keep-data does not cover it.
docker rm -fv buildkitd 2>/dev/null || true
docker volume rm hostforge-buildkit 2>/dev/null || true

systemctl daemon-reload 2>/dev/null || true

kept_volumes=""
if ! docker info >/dev/null 2>&1; then
  echo "warning: Docker is not answering; HostForge's containers were not checked." >&2
elif [[ "${KEEP_DATA}" -eq 1 ]]; then
  echo "==> Keeping application and database containers (--keep-data)"
else
  echo "==> Removing application and database containers"
  managed="label=dev.hostforge.managed=true"
  # Stopped first, with time to spare: a database must finish writing.
  docker ps -q --filter "${managed}" | xargs -r docker stop --time 60 >/dev/null
  docker ps -aq --filter "${managed}" | xargs -r docker rm -fv >/dev/null
  docker network ls -q --filter "${managed}" | xargs -r docker network rm >/dev/null
  docker image ls --filter 'reference=hostforge/*' --filter 'reference=hostforge-railpack' --format '{{.Repository}}:{{.Tag}}' | xargs -r docker image rm >/dev/null
  kept_volumes="$(docker volume ls -q --filter "${managed}")"
fi

echo "==> Removing HostForge binaries and Railpack/BuildKit helpers"
rm -f "${PREFIX}/bin/hostforge-server" "${PREFIX}/bin/hostforge"
rm -f /usr/local/bin/railpack /usr/local/bin/buildctl
rm -rf /usr/local/lib/hostforge

if [[ "${KEEP_DATA}" -eq 1 ]]; then
  echo "==> Keeping /etc/hostforge (--keep-data): its key decrypts the kept data"
else
  echo "==> Removing /etc/hostforge (secrets, config)"
  rm -rf /etc/hostforge
fi

# The install tree: a source checkout, or the release tree the bootstrapper
# unpacks. Leaving it behind means the next install silently starts from
# whatever version was there before, which is exactly the confusion an
# uninstall is meant to clear. Any staging directories from an interrupted
# install or update go with it.
echo "==> Removing ${INSTALL_DIR}"
rm -rf "${INSTALL_DIR}" "${INSTALL_DIR}".replaced.* 2>/dev/null || true
rm -rf "$(dirname "${INSTALL_DIR}")"/.hostforge-install.* "$(dirname "${INSTALL_DIR}")"/.hostforge-update.* 2>/dev/null || true

if [[ "${KEEP_DATA}" -eq 1 ]]; then
  echo "==> Keeping ${DATA_DIR} (--keep-data)"
else
  echo "==> Removing ${DATA_DIR} (database, worktrees, build artifacts, deploy logs)"
  rm -rf "${DATA_DIR}"
fi

echo "==> Removing HostForge's Caddy routes"
# Caddy itself, and any non-HostForge Caddyfile content, is left alone. Caddy
# refuses to start when an imported file is missing, so the imports go together
# with the files. The kept settings still name the files, so with --keep-data
# both stay and the files are emptied.
if [[ "${KEEP_DATA}" -eq 1 ]]; then
  for snippet in /etc/caddy/hostforge.d/control-plane.caddy /etc/caddy/hostforge.d/routes.caddy; do
    [[ ! -f "${snippet}" ]] || : >"${snippet}"
  done
else
  rm -f /etc/caddy/hostforge.d/control-plane.caddy /etc/caddy/hostforge.d/routes.caddy
  rmdir /etc/caddy/hostforge.d 2>/dev/null || true
  sed -i -E \
    -e '\#^[[:space:]]*import[[:space:]]+/etc/caddy/hostforge\.d/(control-plane|routes)\.caddy[[:space:]]*$#d' \
    -e '/^# HostForge control-plane and deployment routes are managed in writable imports\.$/d' \
    /etc/caddy/Caddyfile 2>/dev/null || true
fi
if systemctl is-active --quiet caddy && ! systemctl reload caddy; then
  echo "warning: Caddy could not reload /etc/caddy/Caddyfile; it still serves the old routes." >&2
fi

if [[ "${KEEP_USER}" -eq 1 ]]; then
  echo "==> Keeping the hostforge system user"
else
  echo "==> Removing the hostforge system user and group"
  userdel hostforge 2>/dev/null || true
  groupdel hostforge 2>/dev/null || true
fi

if command -v ufw >/dev/null 2>&1; then
  echo "==> Removing the UFW rule for HostForge's PostgreSQL gateway (5432/tcp)"
  ufw delete allow 5432/tcp 2>/dev/null || true
fi

cat <<'EOF'

HostForge removed. Docker, Node.js, Caddy, and fail2ban were left installed
-- bootstrap-ubuntu.sh reuses them idempotently on the next run.

Re-install with:
  curl -fsSL https://raw.githubusercontent.com/furious-fury/HostForge/main/scripts/bootstrap-ubuntu.sh | sudo bash
EOF

if [[ "${KEEP_DATA}" -eq 1 ]]; then
  cat <<'EOF'

Your data, settings and secrets were kept. Applications and databases are
still running, but no domain reaches them until HostForge is installed again.
EOF
elif [[ -n "${kept_volumes}" ]]; then
  cat <<EOF

These volumes still hold the data of your databases and apps:
${kept_volumes}
Delete one for good with: docker volume rm NAME
EOF
fi
