#!/usr/bin/env bash
# HostForge installer: build, download, or reuse binaries, install under a
# prefix, optionally systemd.
# Idempotent: safe to re-run; does not overwrite an existing /etc/hostforge/hostforge.env.
#
# Usage (from repo clone):
#   ./scripts/install.sh [--prefix /usr/local] [--data-dir /var/lib/hostforge] [--with-systemd] [--interactive] [--skip-build|--download-release]
#
# Set HOSTFORGE_VERSION (e.g. HOSTFORGE_VERSION=v0.8.0) to pin --download-release
# to a specific tagged release instead of the latest one. Setting HOSTFORGE_VERSION
# alone also implies --download-release.
#
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "${REPO_ROOT}/scripts/lib/env-file.sh"
PREFIX="/usr/local"
DATA_DIR="/var/lib/hostforge"
WITH_SYSTEMD=0
SKIP_BUILD=0
DOWNLOAD_RELEASE=0
INTERACTIVE=0
GITHUB_REPO="furious-fury/HostForge"

usage() {
  sed -n '1,80p' "$0" | sed -n '/^# /s/^# //p' | head -n 20
  cat <<'EOF'

Options:
  --prefix PATH        Install directory (default: /usr/local). Binaries: PREFIX/bin/
  --data-dir PATH      Server data directory used in systemd unit (default: /var/lib/hostforge)
  --with-systemd       Create hostforge user, data dirs, env example, systemd unit (requires root)
  --interactive        On first systemd install, generate the secrets instead of leaving them empty
  --skip-build         Do not run go build; use ./hostforge-server in repo root
  --download-release   Download a tagged release tarball instead of building (see HOSTFORGE_VERSION above)
  -h, --help           Show this help

Examples:
  ./scripts/install.sh
  sudo ./scripts/install.sh --with-systemd
  HOSTFORGE_VERSION=v0.8.0 sudo ./scripts/install.sh --with-systemd --download-release
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --prefix)
      PREFIX="${2:?}"
      shift 2
      ;;
    --data-dir)
      DATA_DIR="${2:?}"
      shift 2
      ;;
    --with-systemd)
      WITH_SYSTEMD=1
      shift
      ;;
    --interactive)
      INTERACTIVE=1
      shift
      ;;
    --skip-build)
      SKIP_BUILD=1
      shift
      ;;
    --download-release)
      DOWNLOAD_RELEASE=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [[ -n "${HOSTFORGE_VERSION:-}" ]]; then
  DOWNLOAD_RELEASE=1
fi

if [[ "${SKIP_BUILD}" -eq 1 && "${DOWNLOAD_RELEASE}" -eq 1 ]]; then
  echo "error: --skip-build and --download-release (or HOSTFORGE_VERSION) are mutually exclusive." >&2
  exit 2
fi

# Only a source build needs the repository itself. A release install needs
# this script and its siblings (scripts/lib, the env example, the Caddy
# layout migration), which travel together in whatever tree this script was
# unpacked into -- a clone, or an extracted source tarball. Demanding go.mod
# for those too would rule out installing without git on the host, which is
# the whole point of --download-release.
if [[ "${SKIP_BUILD}" -eq 0 && "${DOWNLOAD_RELEASE}" -eq 0 ]]; then
  if [[ ! -f "${REPO_ROOT}/go.mod" ]]; then
    echo "error: go.mod not found; a source build must run from a HostForge repository clone." >&2
    echo "To install a prebuilt release instead, pass --download-release (or set HOSTFORGE_VERSION)." >&2
    exit 1
  fi
fi

BIN_DIR="${PREFIX}/bin"
TMP_BIN="${REPO_ROOT}/.install-build"
mkdir -p "${BIN_DIR}" 2>/dev/null || true

# resolve_latest_release_tag queries GitHub for the newest published release
# tag, used when --download-release is given without a HOSTFORGE_VERSION pin.
resolve_latest_release_tag() {
  echo "Looking up the latest HostForge release..." >&2
  local tag
  tag="$(curl -fsSL "https://api.github.com/repos/${GITHUB_REPO}/releases/latest" \
    | sed -n 's/^ *"tag_name": *"\([^"]*\)".*/\1/p' | head -n1)"
  if [[ -z "${tag}" ]]; then
    echo "error: could not resolve the latest release tag from the GitHub API." >&2
    exit 1
  fi
  printf '%s' "${tag}"
}

# download_release fetches and verifies the tagged release tarball for the
# host architecture, landing the server binary and web/dist in the exact
# places the build step would have — so every downstream step (install_bin,
# systemd generation, WorkingDirectory=REPO_ROOT) is unchanged.
download_release() {
  local version="$1" arch tarball dl_url checksums_url expected actual
  case "$(uname -m)" in
    x86_64|amd64) arch="amd64" ;;
    aarch64|arm64) arch="arm64" ;;
    *)
      echo "error: unsupported architecture $(uname -m) for --download-release; use a plain build instead." >&2
      exit 1
      ;;
  esac

  if ! command -v curl >/dev/null 2>&1; then
    echo "error: curl is required for --download-release." >&2
    exit 1
  fi

  mkdir -p "${TMP_BIN}"
  tarball="hostforge-${version}-linux-${arch}.tar.gz"
  dl_url="https://github.com/${GITHUB_REPO}/releases/download/${version}/${tarball}"
  checksums_url="https://github.com/${GITHUB_REPO}/releases/download/${version}/checksums.txt"

  echo "Downloading HostForge ${version} (${arch})..."
  if ! curl -fsSL -o "${TMP_BIN}/${tarball}" "${dl_url}"; then
    echo "error: failed to download ${dl_url}; check HOSTFORGE_VERSION and network access." >&2
    exit 1
  fi
  if ! curl -fsSL -o "${TMP_BIN}/checksums.txt" "${checksums_url}"; then
    echo "error: failed to download ${checksums_url}." >&2
    exit 1
  fi

  # Exact-filename match, not `sha256sum -c` (requires every listed file
  # present) and not a substring grep (could match a longer filename sharing
  # this one's prefix).
  expected="$(awk -v f="${tarball}" '$2==f{print $1}' "${TMP_BIN}/checksums.txt")"
  if [[ -z "${expected}" ]]; then
    echo "error: ${tarball} is not listed in checksums.txt" >&2
    exit 1
  fi
  actual="$(sha256sum "${TMP_BIN}/${tarball}" | awk '{print $1}')"
  if [[ "${expected}" != "${actual}" ]]; then
    echo "error: checksum mismatch for ${tarball} (expected ${expected}, got ${actual})" >&2
    exit 1
  fi

  echo "Extracting ${tarball}..."
  tar -xzf "${TMP_BIN}/${tarball}" -C "${TMP_BIN}"
  if [[ ! -x "${TMP_BIN}/hostforge-server" ]]; then
    echo "error: ${tarball} did not contain an executable hostforge-server." >&2
    exit 1
  fi

  # Stricter than --skip-build on purpose: --skip-build only checks the
  # binary is executable and never verifies web/dist exists at all, silently
  # inheriting static_ui.go's own soft-fail-and-warn behavior. A corrupted or
  # short tarball extraction here must fail the installer, not silently ship
  # a UI-less HostForge.
  if [[ ! -f "${TMP_BIN}/web/dist/index.html" ]]; then
    echo "error: ${tarball} did not contain web/dist/index.html." >&2
    exit 1
  fi
  rm -rf "${REPO_ROOT}/web/dist"
  mkdir -p "${REPO_ROOT}/web"
  mv "${TMP_BIN}/web/dist" "${REPO_ROOT}/web/dist"
  if [[ ! -f "${REPO_ROOT}/web/dist/index.html" ]]; then
    echo "error: web/dist/index.html missing after installing the downloaded release." >&2
    exit 1
  fi

  HF_SRV="${TMP_BIN}/hostforge-server"
}

if [[ "${DOWNLOAD_RELEASE}" -eq 1 ]]; then
  RELEASE_VERSION="${HOSTFORGE_VERSION:-}"
  if [[ -z "${RELEASE_VERSION}" ]]; then
    RELEASE_VERSION="$(resolve_latest_release_tag)"
  fi
  download_release "${RELEASE_VERSION}"
elif [[ "${SKIP_BUILD}" -eq 0 ]]; then
	mkdir -p "${TMP_BIN}"
	echo "Building hostforge-server..."
	# Static, because HostForge also runs itself in a container without libraries.
	(cd "${REPO_ROOT}" && CGO_ENABLED=0 go build -o "${TMP_BIN}/hostforge-server" ./cmd/server)
	if ! command -v npm >/dev/null 2>&1; then
		echo "error: npm is required to build web/dist; install Node.js 20+ and rerun the installer." >&2
		exit 1
	fi
	echo "Building HostForge web UI..."
	(cd "${REPO_ROOT}/web" && npm ci && npm run build)
  HF_SRV="${TMP_BIN}/hostforge-server"
else
  HF_SRV="${REPO_ROOT}/hostforge-server"
  if [[ ! -x "${HF_SRV}" ]]; then
    echo "error: --skip-build requires executable ${HF_SRV}" >&2
    exit 1
  fi
  # Same strictness download_release applies to its own extraction. The
  # server resolves the UI from "web/dist" relative to its working
  # directory and, when that is missing, logs one warning and serves the
  # API with no UI at all (cmd/server/static_ui.go). A silent UI-less
  # install is worse than a failed one.
  if [[ ! -f "${REPO_ROOT}/web/dist/index.html" ]]; then
    echo "error: --skip-build requires ${REPO_ROOT}/web/dist/index.html; without it the server starts with no UI." >&2
    exit 1
  fi
fi

install_bin() {
  local src="$1" name="$2"
  if [[ -w "${BIN_DIR}" ]]; then
    install -m 0755 "${src}" "${BIN_DIR}/${name}"
  else
    echo "Installing ${name} to ${BIN_DIR} (may prompt for sudo)..."
    sudo install -m 0755 "${src}" "${BIN_DIR}/${name}"
  fi
}

echo "Installing binaries to ${BIN_DIR}/ ..."
install_bin "${HF_SRV}" "hostforge-server"

if [[ "${SKIP_BUILD}" -eq 0 ]]; then
  rm -rf "${TMP_BIN}"
fi

if [[ "${WITH_SYSTEMD}" -eq 0 ]]; then
  # Reconstruct the exact re-run command for a systemd install, propagating
  # whichever artifact source this run used. Note: `${SKIP_BUILD:+...}` looks
  # tempting here but is wrong — SKIP_BUILD holds the string "0" or "1", both
  # non-empty, so `:+` would always expand. Use explicit -eq checks instead.
  RERUN_CMD="sudo $0 --prefix ${PREFIX} --data-dir ${DATA_DIR} --with-systemd"
  if [[ "${SKIP_BUILD}" -eq 1 ]]; then
    RERUN_CMD="${RERUN_CMD} --skip-build"
  elif [[ "${DOWNLOAD_RELEASE}" -eq 1 ]]; then
    RERUN_CMD="${RERUN_CMD} --download-release"
  fi
  if [[ -n "${HOSTFORGE_VERSION:-}" ]]; then
    RERUN_CMD="HOSTFORGE_VERSION=${HOSTFORGE_VERSION} ${RERUN_CMD}"
  fi
  cat <<EOF

Installed:
  ${BIN_DIR}/hostforge-server

Next steps:
  - Set secrets (see README "Authentication" and scripts/hostforge-server.env.example).
  - Run: hostforge-server -data-dir <dir> -listen <addr>
  - Install Caddy separately for TLS; point a route at HostForge if exposing the UI.
  - For systemd + data under ${DATA_DIR}, re-run: ${RERUN_CMD}
EOF
  exit 0
fi

if [[ "$(id -u)" -ne 0 ]]; then
  echo "error: --with-systemd requires root (sudo)." >&2
  exit 1
fi

if ! command -v systemctl >/dev/null 2>&1; then
  echo "error: systemctl not found; omit --with-systemd or install systemd." >&2
  exit 1
fi

if ! command -v ss >/dev/null 2>&1; then
  echo "error: ss is required to verify TCP/5432 ownership; install the iproute2 package and rerun this installer." >&2
  exit 1
fi
if [[ -n "$(ss -H -ltn 'sport = :5432')" ]]; then
  managed_gateway_id=""
  if command -v docker >/dev/null 2>&1; then
    if ! managed_gateway_id="$(docker ps \
      --filter 'label=dev.hostforge.managed=true' \
      --filter 'label=dev.hostforge.resource-type=database-gateway-container' \
      --filter 'label=dev.hostforge.database-gateway-engine=postgresql' \
      --filter 'publish=5432' \
      --format '{{.ID}}' 2>/dev/null)"; then
      managed_gateway_id=""
    fi
  fi
  if [[ -z "${managed_gateway_id}" ]]; then
    echo "error: TCP/5432 is occupied by a listener HostForge does not own; setup cannot safely reserve the PostgreSQL gateway port." >&2
    exit 1
  fi
  echo "TCP/5432 is already owned by the active HostForge PostgreSQL gateway; continuing the idempotent update."
fi

if ! getent passwd hostforge >/dev/null 2>&1; then
  echo "Creating system user and group hostforge..."
  useradd --system --user-group --home-dir "${DATA_DIR}" --create-home --shell /usr/sbin/nologin hostforge
else
  echo "User hostforge already exists."
fi

echo "Creating data directory ${DATA_DIR}..."
install -d -m 0750 -o hostforge -g hostforge "${DATA_DIR}"

ETC_DIR="/etc/hostforge"
install -d -m 0750 -o root -g hostforge "${ETC_DIR}"

ENV_EXAMPLE="${REPO_ROOT}/scripts/hostforge-server.env.example"
ENV_FILE="${ETC_DIR}/hostforge.env"
if [[ ! -f "${ENV_FILE}" ]]; then
  if [[ "${INTERACTIVE}" -eq 1 ]]; then
    if ! command -v openssl >/dev/null 2>&1; then
      echo "error: openssl is required for interactive secret generation." >&2
      exit 1
    fi
    # Nobody has to choose or keep this one. It is for scripts that call the
    # API; people sign in with a password or with GitHub.
    api_token="$(openssl rand -hex 32)"
    session_secret="$(openssl rand -base64 48 | tr -d '\n')"
    webhook_secret="$(openssl rand -hex 32)"
    encryption_key="$(openssl rand -base64 32 | tr -d '\n')"
    env_tmp="$(mktemp)"
    cat >"${env_tmp}" <<EOF
# Created by HostForge interactive installer. Keep this file private.
HOSTFORGE_API_TOKEN=${api_token}
HOSTFORGE_SESSION_SECRET=${session_secret}
HOSTFORGE_WEBHOOK_SECRET=${webhook_secret}
HOSTFORGE_ENV_ENCRYPTION_KEY=${encryption_key}
HOSTFORGE_LISTEN=127.0.0.1:8080
HOSTFORGE_DATA_DIR=${DATA_DIR}
HOSTFORGE_WEBHOOK_RATE_LIMIT_PER_MINUTE=60
EOF
    install -m 0640 -o root -g hostforge "${env_tmp}" "${ENV_FILE}"
    rm -f "${env_tmp}"
    unset api_token session_secret webhook_secret encryption_key
    echo "Created ${ENV_FILE} with generated secrets."
  elif [[ -f "${ENV_EXAMPLE}" ]]; then
    env_tmp="$(mktemp)"
    sed \
      -e "s|^HOSTFORGE_DATA_DIR=.*|HOSTFORGE_DATA_DIR=${DATA_DIR}|" \
      -e "s|^HOSTFORGE_LISTEN=.*|HOSTFORGE_LISTEN=127.0.0.1:8080|" \
      "${ENV_EXAMPLE}" >"${env_tmp}"
    install -m 0640 -o root -g hostforge "${env_tmp}" "${ENV_FILE}"
    rm -f "${env_tmp}"
    echo "Created ${ENV_FILE} — edit and set HOSTFORGE_API_TOKEN, HOSTFORGE_SESSION_SECRET, HOSTFORGE_WEBHOOK_SECRET before starting."
  else
    echo "warning: ${ENV_EXAMPLE} missing; create ${ENV_FILE} manually." >&2
  fi
else
  echo "Keeping existing ${ENV_FILE}"
fi

# The command for people on the server. For a login, systemd reads the environment
# file the same way as for the service, which a shell would not.
command_tmp="$(mktemp)"
cat >"${command_tmp}" <<COMMAND
#!/usr/bin/env bash
# Created by the HostForge installer.
set -euo pipefail
# The installer adds --new-server, which prints the first password.
if [[ "\$*" != update && "\$*" != login && "\$*" != new-api-token && "\$*" != "login --new-server" ]]; then
  echo "usage: sudo hostforge <command>" >&2
  echo "  login    Print a link that signs you in to HostForge once." >&2
  echo "  update   Install the newest release and restart HostForge." >&2
  echo "  new-api-token" >&2
  echo "           Replace the token that scripts use, and restart HostForge." >&2
  exit 2
fi
if [[ "\$(id -u)" -ne 0 ]]; then
  echo "error: run it as root: sudo hostforge \$1" >&2
  exit 1
fi
if [[ "\$1" == update ]]; then
  export HF_REPO_DIR="${REPO_ROOT}"
  # A release update replaces the whole folder. A checkout is pulled and built
  # instead, so that nobody loses work.
  if [[ -e "\${HF_REPO_DIR}/.git" ]]; then
    export HF_FROM_SOURCE=1
  fi
  exec "\${HF_REPO_DIR}/scripts/vps-update-and-smoke.sh"
fi
if [[ "\$1" == new-api-token ]]; then
  # Written beside the file and moved over it, so a full disk cannot leave half
  # of it.
  new_env="\$(mktemp "${ENV_FILE}.XXXXXX")"
  trap 'rm -f "\${new_env}"' EXIT
  grep -v '^[[:space:]]*HOSTFORGE_API_TOKEN=' "${ENV_FILE}" >"\${new_env}"
  echo "HOSTFORGE_API_TOKEN=\$(openssl rand -hex 32)" >>"\${new_env}"
  chown --reference="${ENV_FILE}" "\${new_env}"
  chmod --reference="${ENV_FILE}" "\${new_env}"
  mv "\${new_env}" "${ENV_FILE}"
  systemctl restart hostforge-server
  echo "The old token no longer works. The new one is HOSTFORGE_API_TOKEN in ${ENV_FILE}."
  exit
fi
exec systemd-run --quiet --wait --pipe --collect -p User=hostforge -p Group=hostforge \\
  -p EnvironmentFile="${ENV_FILE}" "${BIN_DIR}/hostforge-server" "\$@" -data-dir "${DATA_DIR}"
COMMAND
install -m 0755 "${command_tmp}" "${BIN_DIR}/hostforge"
rm -f "${command_tmp}"

# Many cloud providers answer on this address with data of the server, and
# sometimes with keys. No app needs it. The rule is for containers only, and
# only for HTTP, because some providers also have their DNS server there.
METADATA_UNIT="/etc/systemd/system/hostforge-block-metadata.service"
if command -v docker >/dev/null 2>&1 && command -v iptables >/dev/null 2>&1; then
  metadata_is_new=0
  [[ -f "${METADATA_UNIT}" ]] || metadata_is_new=1
  cat >"${METADATA_UNIT}" <<'UNIT'
[Unit]
Description=Keep HostForge apps away from the metadata address of the cloud provider
After=docker.service
Requires=docker.service
PartOf=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/sh -c 'iptables -w -C DOCKER-USER -d 169.254.169.254 -p tcp --dport 80 -j REJECT 2>/dev/null || iptables -w -I DOCKER-USER -d 169.254.169.254 -p tcp --dport 80 -j REJECT'
ExecStop=-/usr/sbin/iptables -w -D DOCKER-USER -d 169.254.169.254 -p tcp --dport 80 -j REJECT

[Install]
WantedBy=docker.service
UNIT
  systemctl daemon-reload
  # Only the first time, so an update does not undo a choice to turn it off.
  if [[ "${metadata_is_new}" -eq 1 ]] && ! systemctl enable --now hostforge-block-metadata; then
    echo "warning: apps can reach the metadata address of the cloud provider. See: systemctl status hostforge-block-metadata" >&2
  fi
fi

UNIT_PATH="/etc/systemd/system/hostforge-server.service"
SERVER_BIN="${BIN_DIR}/hostforge-server"
cat >"${UNIT_PATH}" <<UNIT
[Unit]
Description=HostForge control plane (API, UI, webhooks)
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
User=hostforge
Group=hostforge
EnvironmentFile=-${ENV_FILE}
# HOSTFORGE_LISTEN and all secrets come from EnvironmentFile; cmd/server defaults -listen from env.
WorkingDirectory=${REPO_ROOT}
ExecStart=${SERVER_BIN} -data-dir ${DATA_DIR}
Restart=on-failure
RestartSec=5
# Signal only the main process on stop. systemd's default (control-group)
# SIGTERMs every process in the cgroup, which includes the railpack and
# buildctl children a deploy spawns -- so a restart killed the build at the
# same instant it asked the server to shut down, and cmd/server's deploy
# drain was left draining something already dead. The deploy then surfaced
# its child's "signal: terminated" as railpack_build_failed, sending
# operators to debug a build that never actually broke.
#
# With mixed, the children outlive the SIGTERM and the drain can finish a
# short build; anything still running when the drain gives up is marked
# interrupted, and systemd SIGKILLs the stragglers at TimeoutStopSec.
KillMode=mixed
# Stated rather than defaulted, so it is visibly larger than the drain budget
# (HOSTFORGE_SHUTDOWN_TIMEOUT_SECONDS, 30s). If this ever drops below that,
# systemd kills the process mid-drain and the drain becomes decorative again.
TimeoutStopSec=60
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT

if getent group docker >/dev/null 2>&1; then
  echo "Adding hostforge to docker group (restart hostforge-server after first deploy setup if needed)..."
  usermod -aG docker hostforge 2>/dev/null || true
fi
if getent group caddy >/dev/null 2>&1; then
  echo "Adding hostforge to caddy group for managed route snippets..."
  usermod -aG caddy hostforge
  bash "${REPO_ROOT}/scripts/migrate-caddy-layout.sh"
  CADDY_STORAGE_ROOT="$(hostforge_read_env_value "${ENV_FILE}" HOSTFORGE_CADDY_STORAGE_ROOT)"
  if [[ -z "${CADDY_STORAGE_ROOT}" ]]; then
    CADDY_STORAGE_ROOT="/var/lib/caddy/.local/share/caddy"
  elif [[ "${CADDY_STORAGE_ROOT}" != /* ]]; then
    echo "error: HOSTFORGE_CADDY_STORAGE_ROOT must be an absolute path so installer ACLs can be scoped safely." >&2
    exit 1
  fi
  CADDY_CERTIFICATE_ROOT="${CADDY_STORAGE_ROOT}/certificates"
  if ! getent passwd caddy >/dev/null 2>&1; then
    echo "error: the caddy group exists but the caddy service account is unavailable." >&2
    exit 1
  fi
  # Establish the default ACL before Caddy writes or renews gateway material.
  install -d -m 0700 -o caddy -g caddy "${CADDY_CERTIFICATE_ROOT}"
  if [[ -d "${CADDY_CERTIFICATE_ROOT}" ]]; then
    if ! command -v setfacl >/dev/null 2>&1; then
      echo "error: the acl package is required to grant HostForge read-only access to the reserved Caddy certificate pair." >&2
      echo "Install it with 'apt-get install acl' and rerun this installer." >&2
      exit 1
    fi
    echo "Granting hostforge narrow read-only traversal of Caddy certificate storage..."
    current_path="${CADDY_STORAGE_ROOT}"
    while [[ "${current_path}" != "/var/lib" && "${current_path}" != "/" ]]; do
      setfacl -m u:hostforge:--x "${current_path}"
      current_path="$(dirname "${current_path}")"
    done
    setfacl -R -m u:hostforge:rX "${CADDY_CERTIFICATE_ROOT}"
    setfacl -d -m u:hostforge:rX "${CADDY_CERTIFICATE_ROOT}"
    if ! runuser -u hostforge -- test -r "${CADDY_CERTIFICATE_ROOT}" || ! runuser -u hostforge -- test -x "${CADDY_CERTIFICATE_ROOT}"; then
      echo "error: HostForge cannot read and traverse ${CADDY_CERTIFICATE_ROOT} after ACL setup." >&2
      exit 1
    fi
    hostforge_ensure_env_default "${ENV_FILE}" HOSTFORGE_CADDY_STORAGE_ROOT "${CADDY_STORAGE_ROOT}"
    chown root:hostforge "${ENV_FILE}"
    chmod 0640 "${ENV_FILE}"
    echo "Caddy certificate discovery root is configured at ${CADDY_STORAGE_ROOT}."
  fi
fi

if command -v ufw >/dev/null 2>&1; then
  echo "Reserving UFW TCP/5432 for the opt-in HostForge PostgreSQL gateway..."
  ufw allow 5432/tcp >/dev/null
else
  echo "NOTICE: UFW is not installed. Allow inbound TCP/5432 manually before enabling the PostgreSQL gateway."
fi

systemctl daemon-reload
systemctl enable hostforge-server.service

cat <<EOF

systemd unit installed: ${UNIT_PATH}
Environment file: ${ENV_FILE} (edit secrets before start)

Commands:
  sudo systemctl start hostforge-server
  sudo systemctl status hostforge-server
  sudo hostforge login                     (prints a one-time sign-in link)
  sudo hostforge update                    (installs the newest release)

Caddy: install separately; open 80/443; reverse_proxy to HostForge if not on loopback.
GitHub webhook URL uses path from HOSTFORGE_WEBHOOK_BASE_PATH (default /hooks/github).
EOF
