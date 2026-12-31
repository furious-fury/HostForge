#!/usr/bin/env bash
# HostForge Ubuntu 24.04 bootstrapper. Run as root on a fresh VPS.
#
# Example:
#   curl -fsSL https://raw.githubusercontent.com/furious-fury/HostForge/main/scripts/bootstrap-ubuntu.sh | sudo bash
#
# Installs the latest published release: a checksum-verified prebuilt binary
# and UI, downloaded over plain HTTPS. Nothing is compiled here, and git is
# not used or required -- the host needs neither the Go nor the Node
# toolchain to run HostForge, only to build it.
#
# To install unreleased code from a branch instead, which does clone and
# build and therefore does install Go and Node:
#   curl -fsSL .../scripts/bootstrap-ubuntu.sh | sudo bash -s -- --from-source
#   HOSTFORGE_REF=my-branch sudo bash bootstrap-ubuntu.sh
#
# Set HOSTFORGE_VERSION=vX.Y.Z to pin a specific release instead of the
# latest one.
#
# The control plane remains loopback-bound. Complete initial access through an
# SSH tunnel until a hostname is configured; do not expose password login over
# unauthenticated HTTP on a public IP address.
set -euo pipefail

REPOSITORY="https://github.com/furious-fury/HostForge.git"
GITHUB_REPO="furious-fury/HostForge"
INSTALL_DIR="/opt/hostforge"
# Only HostForge up to 0.9.8 uses the Railpack that this script installs. Newer
# releases bring their own. This script comes from main but installs the latest
# release, so remove Railpack from it only after 0.10.0 is out.
RAILPACK_VERSION="v0.23.0"
RAILPACK_SHA256_AMD64="e8bffc181c13e68c1c78ec618f1418e60b1602ec548f3ec1054996394ce0f06a"
RAILPACK_SHA256_ARM64="d4505d0f5f9f48c6350ad349111e10a1f5ba16c118834c85c6d0ecd630b25c34"
BUILDKIT_IMAGE="moby/buildkit@sha256:0168606be2315b7c807a03b3d8aa79beefdb31c98740cebdffdfeebf31190c9f"
RAILPACK_FRONTEND="ghcr.io/railwayapp/railpack-frontend@sha256:ba4c430961d9ee3215c64807727a4b11e2198daac31250e9db9eaf9cee4624d6"

FROM_SOURCE=0
for arg in "$@"; do
  case "${arg}" in
    --from-source)
      FROM_SOURCE=1
      ;;
    -h|--help)
      sed -n '2,22p' "$0" | sed -n '/^#/s/^# \{0,1\}//p'
      exit 0
      ;;
    *)
      echo "unknown option: ${arg}" >&2
      exit 2
      ;;
  esac
done
# Asking for a specific ref only makes sense against a checkout, so it
# selects source mode on its own.
if [[ -n "${HOSTFORGE_REF:-}" ]]; then
  FROM_SOURCE=1
fi
REF="${HOSTFORGE_REF:-main}"

if [[ "$(id -u)" -ne 0 ]]; then
  echo "error: run as root (for example: sudo bash bootstrap-ubuntu.sh)" >&2
  exit 1
fi
if ! grep -q '^ID=ubuntu' /etc/os-release; then
  echo "error: this bootstrapper currently supports Ubuntu only." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
# git is deliberately absent: a release install fetches over plain HTTPS and
# never invokes it. Source mode installs it below, alongside the toolchains
# only that mode needs.
# sqlite3 is the read-only CLI the acceptance and maintenance scripts use to
# inspect hostforge.db (operations-queue-acceptance.sh). The server itself
# needs no such package -- it uses a pure-Go SQLite driver -- so this is for
# the operator's toolkit, not the runtime.
apt-get install -y acl ca-certificates curl gnupg iproute2 ufw fail2ban snapd sqlite3
# HostForge's own gateway may hold the port after uninstall.sh --keep-data;
# install.sh checks again that it is really HostForge's.
if [[ -n "$(ss -H -ltn 'sport = :5432')" ]] &&
  [[ -z "$(docker ps -q --filter label=dev.hostforge.resource-type=database-gateway-container --filter publish=5432 2>/dev/null)" ]]; then
  echo "error: TCP/5432 is already occupied; remove or reconfigure the existing listener before installing HostForge." >&2
  exit 1
fi
ufw allow OpenSSH
ufw allow 443/tcp
# Free sslip.io app addresses use plain HTTP until their certificate arrives.
ufw allow 80/tcp
# Reserve the single PostgreSQL gateway ingress. No process listens here until
# the feature is explicitly enabled and its fail-closed checks pass.
ufw allow 5432/tcp
ufw --force enable
systemctl enable --now fail2ban

install -m 0755 -d /etc/apt/keyrings
# --yes, here and for Caddy below: the key is already there when HostForge is
# installed again on the same host, and gpg would stop to ask about it.
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --batch --yes --dearmor -o /etc/apt/keyrings/docker.gpg
chmod a+r /etc/apt/keyrings/docker.gpg
source /etc/os-release
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" >/etc/apt/sources.list.d/docker.list
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker

# Node is a build dependency of the web UI, not a runtime dependency of the
# server: application builds run through Railpack and BuildKit inside Docker,
# and the server itself only ever executes caddy, railpack, and buildctl. A
# release install ships a prebuilt web/dist, so nothing here needs it.
if [[ "${FROM_SOURCE}" -eq 1 ]]; then
  apt-get install -y git
  # apt checks the signature of every package against this key. The setup script
  # of NodeSource does the same, but it is unchecked code that runs as root.
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --batch --yes --dearmor -o /usr/share/keyrings/nodesource.gpg
  chmod a+r /usr/share/keyrings/nodesource.gpg
  # The same file names as that script, so an older install is replaced.
  cat >/etc/apt/sources.list.d/nodesource.sources <<EOF
Types: deb
URIs: https://deb.nodesource.com/node_22.x
Suites: nodistro
Components: main
Architectures: $(dpkg --print-architecture)
Signed-By: /usr/share/keyrings/nodesource.gpg
EOF
  # Ubuntu has an older Node.js under the same name.
  printf 'Package: nodejs\nPin: origin deb.nodesource.com\nPin-Priority: 600\n' >/etc/apt/preferences.d/nodejs
  apt-get update
  apt-get install -y nodejs
fi

apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --batch --yes --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt >/etc/apt/sources.list.d/caddy-stable.list
chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
apt-get update
apt-get install -y caddy

# Likewise Go: only a source build needs a compiler on the host.
if [[ "${FROM_SOURCE}" -eq 1 ]] && ! command -v go >/dev/null 2>&1; then
  snap install go --classic
  ln -sfn /snap/bin/go /usr/local/bin/go
fi

docker pull "${BUILDKIT_IMAGE}"
docker pull "${RAILPACK_FRONTEND}"
# The image declares /var/lib/buildkit as a volume, so without the named mount
# every start would create a new anonymous volume and abandon the last one,
# build cache included. The cache now outlives restarts, so it is bounded:
# keepstorage is "reserved,min free,max used" in MB. BuildKit's own defaults
# scale with the disk and let the cache fill 80% of a small VPS that also
# holds the databases and deployed images.
cat >/etc/systemd/system/buildkitd.service <<EOF
[Unit]
Description=HostForge BuildKit daemon
After=docker.service
Requires=docker.service
[Service]
ExecStartPre=-/usr/bin/docker rm -fv buildkitd
ExecStart=/usr/bin/docker run --name buildkitd --privileged -v /run/buildkit:/run/buildkit -v hostforge-buildkit:/var/lib/buildkit ${BUILDKIT_IMAGE} --addr unix:///run/buildkit/buildkitd.sock --oci-worker-gc-keepstorage 2000,15000,20000
ExecStop=/usr/bin/docker stop buildkitd
Restart=always
RestartSec=3
[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now buildkitd

case "$(dpkg --print-architecture)" in
  amd64) railpack_target=x86_64 railpack_sha256="${RAILPACK_SHA256_AMD64}" ;;
  arm64) railpack_target=arm64 railpack_sha256="${RAILPACK_SHA256_ARM64}" ;;
  *)
    echo "error: HostForge needs an amd64 or arm64 server." >&2
    exit 1
    ;;
esac
railpack_tmp="$(mktemp -d)"
curl -fsSL -o "${railpack_tmp}/railpack.tar.gz" \
  "https://github.com/railwayapp/railpack/releases/download/${RAILPACK_VERSION}/railpack-${RAILPACK_VERSION}-${railpack_target}-unknown-linux-musl.tar.gz"
if ! echo "${railpack_sha256}  ${railpack_tmp}/railpack.tar.gz" | sha256sum --check --status; then
  rm -rf "${railpack_tmp}"
  echo "error: the download of Railpack ${RAILPACK_VERSION} has the wrong checksum." >&2
  exit 1
fi
tar -xzf "${railpack_tmp}/railpack.tar.gz" -C "${railpack_tmp}" railpack
install -d -m 0755 /usr/local/lib/hostforge
install -m 0755 "${railpack_tmp}/railpack" /usr/local/lib/hostforge/railpack
rm -rf "${railpack_tmp}"
ln -sfn /usr/local/lib/hostforge/railpack /usr/local/bin/railpack
cat >/usr/local/bin/buildctl <<EOF
#!/bin/sh
exec /usr/bin/docker run --rm --entrypoint buildctl -v /run/buildkit:/run/buildkit -v /var/lib/hostforge:/var/lib/hostforge:ro ${BUILDKIT_IMAGE} "\$@"
EOF
chmod 0755 /usr/local/bin/buildctl

# resolve_release_tag prints the release to install: HOSTFORGE_VERSION if
# pinned, otherwise the latest published tag.
#
# scripts/install.sh has the same lookup, but it cannot be reused here: the
# tag is needed to fetch the tree that install.sh itself lives in.
resolve_release_tag() {
  if [[ -n "${HOSTFORGE_VERSION:-}" ]]; then
    printf '%s' "${HOSTFORGE_VERSION}"
    return
  fi
  echo "Looking up the latest HostForge release..." >&2
  local tag
  tag="$(curl -fsSL "https://api.github.com/repos/${GITHUB_REPO}/releases/latest" \
    | sed -n 's/^ *"tag_name": *"\([^"]*\)".*/\1/p' | head -n1)"
  if [[ -z "${tag}" ]]; then
    echo "error: could not resolve the latest HostForge release from the GitHub API." >&2
    echo "Pin one with HOSTFORGE_VERSION=vX.Y.Z, or install unreleased code with --from-source." >&2
    exit 1
  fi
  printf '%s' "${tag}"
}

# fetch_source_tree downloads the repository at a tag as a tarball over plain
# HTTPS, rather than cloning it.
#
# This is not a stylistic preference. git's smart-HTTP transport POSTs to
# /git-upload-pack, and GitHub's anti-abuse layer intermittently answers that
# POST with a 401 from data-centre IP ranges -- which git surfaces as a
# username prompt on a public repository, mid-install. The archive endpoint
# is an ordinary GET and is not subject to it. It is also the same request
# shape that fetched this script.
fetch_source_tree() {
  local tag="$1" parent tmp extracted old
  # Staged beside INSTALL_DIR so the swap below is a rename on one
  # filesystem. From /tmp it could be a cross-device copy, which can fail
  # halfway and leave the host with no install tree at all.
  parent="$(dirname "${INSTALL_DIR}")"
  install -d -m 0755 "${parent}"
  tmp="$(mktemp -d "${parent}/.hostforge-install.XXXXXX")"
  old="${INSTALL_DIR}.replaced.$$"
  echo "Downloading HostForge ${tag} source..."
  if ! curl -fsSL "https://github.com/${GITHUB_REPO}/archive/refs/tags/${tag}.tar.gz" \
    | tar -xz -C "${tmp}"; then
    rm -rf "${tmp}"
    echo "error: could not download the HostForge ${tag} source archive." >&2
    exit 1
  fi
  extracted="$(find "${tmp}" -mindepth 1 -maxdepth 1 -type d | head -n1)"
  if [[ -z "${extracted}" || ! -f "${extracted}/scripts/install.sh" ]]; then
    rm -rf "${tmp}"
    echo "error: the HostForge ${tag} source archive did not contain scripts/install.sh." >&2
    exit 1
  fi
  # Replace the old tree only once the new one is known good, and move it
  # aside rather than deleting it, so an interrupted swap leaves something to
  # recover from. Data lives in /var/lib/hostforge and /etc/hostforge and is
  # untouched by any of this.
  if [[ -d "${INSTALL_DIR}" ]]; then
    mv "${INSTALL_DIR}" "${old}"
  fi
  if ! mv "${extracted}" "${INSTALL_DIR}"; then
    [[ -d "${old}" ]] && mv "${old}" "${INSTALL_DIR}"
    rm -rf "${tmp}"
    echo "error: could not install the ${tag} tree at ${INSTALL_DIR}." >&2
    exit 1
  fi
  rm -rf "${tmp}" "${old}"
}

if [[ "${FROM_SOURCE}" -eq 1 ]]; then
  if [[ -d "${INSTALL_DIR}/.git" ]]; then
    git -C "${INSTALL_DIR}" fetch --depth 1 origin "${REF}"
    git -C "${INSTALL_DIR}" checkout -B "${REF}" "origin/${REF}"
  else
    git clone --depth 1 --branch "${REF}" "${REPOSITORY}" "${INSTALL_DIR}"
  fi
  cd "${INSTALL_DIR}"
  ./scripts/install.sh --with-systemd --interactive
else
  RELEASE_TAG="$(resolve_release_tag)"
  fetch_source_tree "${RELEASE_TAG}"
  cd "${INSTALL_DIR}"
  # Pinned so the scripts and the binary are the same release, rather than
  # letting install.sh resolve "latest" a second time and possibly land on a
  # newer tag published between the two lookups.
  HOSTFORGE_VERSION="${RELEASE_TAG}" ./scripts/install.sh \
    --with-systemd --interactive --download-release
fi

# The server resolves the UI from "web/dist" relative to its working
# directory, which is INSTALL_DIR, and starts happily without it -- one
# warning in the journal and an API with no UI. install.sh checks this on
# every path it takes; check it again here, because the silent version of
# this failure is the expensive one to diagnose.
if [[ ! -f "${INSTALL_DIR}/web/dist/index.html" ]]; then
  echo "error: ${INSTALL_DIR}/web/dist/index.html is missing after install; the UI would not be served." >&2
  exit 1
fi

usermod -aG docker hostforge
# Append only when absent, so re-running the bootstrapper does not stack a
# second copy of this block onto hostforge.env. HOSTFORGE_RAILPACK_ENABLED is
# the block's sentinel.
if ! grep -q '^HOSTFORGE_RAILPACK_ENABLED=' /etc/hostforge/hostforge.env 2>/dev/null; then
cat >>/etc/hostforge/hostforge.env <<EOF

# Provisioned build runtime (pinned by bootstrap-ubuntu.sh).
HOSTFORGE_RAILPACK_ENABLED=true
HOSTFORGE_RAILPACK_BIN=/usr/local/bin/railpack
HOSTFORGE_RAILPACK_VERSION=${RAILPACK_VERSION}
HOSTFORGE_RAILPACK_FRONTEND_IMAGE=${RAILPACK_FRONTEND}
HOSTFORGE_BUILDKIT_BIN=/usr/local/bin/buildctl
HOSTFORGE_BUILDKIT_ADDRESS=unix:///run/buildkit/buildkitd.sock
HOSTFORGE_RAILPACK_ARTIFACTS_DIR=/var/lib/hostforge/railpack
HOSTFORGE_RAILPACK_MIN_FREE_DISK_BYTES=10737418240
HOSTFORGE_DEPLOY_CONCURRENCY=2
HOSTFORGE_DATABASE_GATEWAY_OPERATION_CONCURRENCY=1
EOF
fi
# Bootstrap ingress is the sole public control-plane listener. Caddy obtains an
# IP-address certificate before HostForge is started; there is no HTTP fallback.
PUBLIC_IP="$(curl -4fsS https://api.ipify.org)"
BOOTSTRAP_EXPIRES_AT="$(date -u -d '+24 hours' +%Y-%m-%dT%H:%M:%SZ)"
usermod -aG caddy hostforge
# Grant HostForge read/traverse access only to Caddy's certificate subtree so
# it can validate and synchronize the reserved gateway SAN/key pair. Default
# ACLs carry the narrow permission onto renewed certificate files.
install -d -m 0700 -o caddy -g caddy /var/lib/caddy/.local/share/caddy/certificates
setfacl -R -m u:hostforge:rX /var/lib/caddy/.local/share/caddy/certificates
setfacl -d -m u:hostforge:rX /var/lib/caddy/.local/share/caddy/certificates
install -d -m 2770 -o root -g caddy /etc/caddy/hostforge.d

# `tls internal`, not a bare `tls`: Caddy 2.11 rejects the directive with no
# argument outright, so `caddy validate` below fails and -- under set -e --
# the bootstrapper dies before ever starting HostForge, leaving an enabled
# service that was never started.
#
# `internal` is also the honest choice for a raw IP. There is no public CA
# issuance here, so this is Caddy's own local CA and browsers will warn until
# a real domain is configured in onboarding.
cat >/etc/caddy/hostforge.d/control-plane.caddy <<EOF
# generated by hostforge bootstrap; HTTPS only, internal CA on a raw IP
https://${PUBLIC_IP} {
    tls internal
    reverse_proxy 127.0.0.1:8080
}
EOF
chown root:caddy /etc/caddy/hostforge.d/control-plane.caddy
chmod 0640 /etc/caddy/hostforge.d/control-plane.caddy
install -m 0640 -o root -g caddy /dev/null /etc/caddy/hostforge.d/routes.caddy
cat >/etc/caddy/Caddyfile <<EOF
{
    auto_https disable_redirects
}

# HostForge control-plane and deployment routes are managed in writable imports.
import /etc/caddy/hostforge.d/control-plane.caddy
import /etc/caddy/hostforge.d/routes.caddy
EOF
# Sentinel-guarded like the block above: a re-run must not append a second
# copy. Re-bootstrapping an already-provisioned host is unsupported (clear the
# env first); this only prevents an accidental re-run from corrupting the file.
if ! grep -q '^HOSTFORGE_BOOTSTRAP_ENABLED=' /etc/hostforge/hostforge.env 2>/dev/null; then
cat >>/etc/hostforge/hostforge.env <<EOF
HOSTFORGE_BOOTSTRAP_ENABLED=true
HOSTFORGE_BOOTSTRAP_PUBLIC_IP=${PUBLIC_IP}
HOSTFORGE_BOOTSTRAP_HTTPS_PORT=443
HOSTFORGE_BOOTSTRAP_EXPIRES_AT=${BOOTSTRAP_EXPIRES_AT}
HOSTFORGE_CADDY_ROOT_CONFIG=/etc/caddy/Caddyfile
HOSTFORGE_CADDY_CONTROL_PLANE_PATH=/etc/caddy/hostforge.d/control-plane.caddy
HOSTFORGE_CADDY_GENERATED_PATH=/etc/caddy/hostforge.d/routes.caddy
HOSTFORGE_CADDY_STORAGE_ROOT=/var/lib/caddy/.local/share/caddy
HOSTFORGE_SYNC_CADDY=true
HOSTFORGE_SESSION_COOKIE_SECURE=true
EOF
fi
caddy validate --config /etc/caddy/Caddyfile
systemctl restart caddy
# A successful TLS handshake is the certificate-provisioning gate. Do not start
# HostForge if Caddy cannot serve HTTPS at all.
#
# --insecure is required and is not a weakening of this check. The certificate
# is issued by Caddy's internal CA, which this host does not trust by
# construction, so a verifying curl fails every attempt no matter how healthy
# Caddy is -- the gate would stop Caddy and abort a working install. What is
# being proven here is that Caddy is listening and completing a TLS handshake
# on 443, which is exactly what --insecure still proves.
for attempt in $(seq 1 24); do
  if curl --silent --show-error --insecure --output /dev/null --connect-timeout 5 "https://${PUBLIC_IP}/"; then
    break
  fi
  if [[ "${attempt}" -eq 24 ]]; then
    systemctl stop caddy
    echo "error: Caddy did not serve HTTPS on ${PUBLIC_IP}; HostForge was not started." >&2
    exit 1
  fi
  sleep 5
done
systemctl restart hostforge-server
# systemd reports success as soon as the process starts, even when it exits a
# moment later. Open the address printed below, through Caddy, before calling
# HostForge available. --insecure is safe here for the reason given above.
echo "Waiting for HostForge to answer..."
for attempt in $(seq 1 30); do
  if curl --silent --fail --insecure --output /dev/null --max-time 5 "https://${PUBLIC_IP}/"; then
    break
  fi
  if [[ "${attempt}" -eq 30 ]]; then
    echo >&2
    echo "error: HostForge is installed but does not answer on https://${PUBLIC_IP}/. Its last log lines:" >&2
    journalctl --unit hostforge-server --no-pager --output cat --lines 15 >&2 || true
    echo >&2
    echo "Fix the cause, then run: systemctl restart hostforge-server" >&2
    echo "See the full log with: journalctl -u hostforge-server" >&2
    exit 1
  fi
  sleep 2
done

cat <<EOF

HostForge is ready.

Your browser shows a warning on the address below, because a bare IP address
cannot have a public certificate. That is expected. The setup gives HostForge an
address without the warning in its first step.
EOF

# A release before this command has none. It asked for a secret.
if [[ -x /usr/local/bin/hostforge ]]; then
  /usr/local/bin/hostforge login --new-server
  echo
  echo "Locked out later? Run: sudo hostforge login"
else
  echo
  echo "Open HostForge:"
  echo "  https://${PUBLIC_IP}/"
  echo
  echo "Sign in with the admin secret that you chose during this installation."
fi
