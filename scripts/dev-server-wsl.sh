#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ROOT_DIR}/.hostforge.env"
TMP_ENV="${ROOT_DIR}/.hostforge.wsl.env"
LOCAL_ROOT="${ROOT_DIR}/.hostforge-local"
LOCAL_DATA_DIR="${LOCAL_ROOT}/data"

if ! command -v go >/dev/null 2>&1; then
  echo "error: Linux 'go' is not installed in this WSL environment." >&2
  echo "install Go in WSL first, then rerun this script." >&2
  exit 1
fi

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "error: ${ENV_FILE} not found" >&2
  exit 1
fi

mkdir -p "${LOCAL_ROOT}" "${LOCAL_DATA_DIR}"
tr -d '\r' < "${ENV_FILE}" > "${TMP_ENV}"

set -a
source "${TMP_ENV}"
set +a

# Keep local credentials deterministic instead of inheriting the VPS token.
export HOSTFORGE_API_TOKEN="${HOSTFORGE_LOCAL_API_TOKEN:-admin}"
export HOSTFORGE_SESSION_SECRET="${HOSTFORGE_SESSION_SECRET:-local-dev-session-secret-12345}"
export HOSTFORGE_WEBHOOK_SECRET="${HOSTFORGE_WEBHOOK_SECRET:-local-dev-webhook-secret}"
export HOSTFORGE_ENV_ENCRYPTION_KEY="${HOSTFORGE_ENV_ENCRYPTION_KEY:-MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=}"
export HOSTFORGE_LISTEN="127.0.0.1:8080"
export HOSTFORGE_DATA_DIR="${LOCAL_DATA_DIR}"
export HOSTFORGE_RAILPACK_ENABLED="true"
export HOSTFORGE_RAILPACK_BIN="${HOSTFORGE_LOCAL_RAILPACK_BIN:-railpack}"
export HOSTFORGE_RAILPACK_VERSION="${HOSTFORGE_LOCAL_RAILPACK_VERSION:-v0.23.0}"
export HOSTFORGE_RAILPACK_FRONTEND_IMAGE="${HOSTFORGE_LOCAL_RAILPACK_FRONTEND_IMAGE:-ghcr.io/railwayapp/railpack-frontend@sha256:ba4c430961d9ee3215c64807727a4b11e2198daac31250e9db9eaf9cee4624d6}"
# The buildctl that bootstrap-ubuntu.sh installs runs in a container that sees
# only /var/lib/hostforge. This one sees the local data instead.
BUILDKIT_IMAGE="$(sed -n 's/^BUILDKIT_IMAGE="\(.*\)"\r\{0,1\}$/\1/p' "${ROOT_DIR}/scripts/bootstrap-ubuntu.sh")"
LOCAL_BUILDCTL="${LOCAL_ROOT}/bin/buildctl"
mkdir -p "$(dirname "${LOCAL_BUILDCTL}")"
cat >"${LOCAL_BUILDCTL}" <<WRAPPER
#!/bin/sh
exec docker run --rm --entrypoint buildctl -v /run/buildkit:/run/buildkit -v "${LOCAL_ROOT}:${LOCAL_ROOT}:ro" ${BUILDKIT_IMAGE} "\$@"
WRAPPER
chmod 0755 "${LOCAL_BUILDCTL}"
export HOSTFORGE_BUILDKIT_BIN="${HOSTFORGE_LOCAL_BUILDKIT_BIN:-${LOCAL_BUILDCTL}}"
export HOSTFORGE_BUILDKIT_ADDRESS="${HOSTFORGE_LOCAL_BUILDKIT_ADDRESS:-unix:///run/buildkit/buildkitd.sock}"
export HOSTFORGE_RAILPACK_ARTIFACTS_DIR="${LOCAL_ROOT}/railpack"
export HOSTFORGE_RAILPACK_BUILD_CONCURRENCY="${HOSTFORGE_LOCAL_RAILPACK_BUILD_CONCURRENCY:-1}"
export HOSTFORGE_RAILPACK_MIN_FREE_DISK_BYTES="${HOSTFORGE_LOCAL_RAILPACK_MIN_FREE_DISK_BYTES:-1073741824}"
export HOSTFORGE_BOOTSTRAP_ENABLED="false"
# Caddy keeps its certificate files private, so there is nothing to poll.
export HOSTFORGE_CADDY_CERT_POLL_INTERVAL_SEC="0"

# Route apps through the Caddy service of this WSL system, once it is set up as
# docs/development.md describes. Without it, apps are reachable on their port.
CADDY_ROOT="/etc/caddy/Caddyfile"
CADDY_ROUTES="/etc/caddy/hostforge.d/hostforge.caddy"
# This script often starts WSL itself, and then Caddy is still starting.
caddy_runs() {
  systemctl is-enabled --quiet caddy 2>/dev/null || return 1
  for _ in {1..20}; do
    systemctl is-active --quiet caddy && return 0
    systemctl is-failed --quiet caddy && return 1
    sleep 0.5
  done
  return 1
}
if [[ -w "$(dirname "${CADDY_ROUTES}")" ]] \
  && grep -qsF "import ${CADDY_ROUTES}" "${CADDY_ROOT}" \
  && caddy_runs; then
  export HOSTFORGE_CADDY_ROOT_CONFIG="${CADDY_ROOT}"
  export HOSTFORGE_CADDY_GENERATED_PATH="${CADDY_ROUTES}"
  export HOSTFORGE_SYNC_CADDY="true"
  export HOSTFORGE_LOCAL_APP_ADDRESSES="true"
  echo "using Caddy: every deployed app gets an address such as http://web-shop.localhost"
else
  unset HOSTFORGE_CADDY_ROOT_CONFIG HOSTFORGE_CADDY_GENERATED_PATH
  export HOSTFORGE_SYNC_CADDY="false"
  export HOSTFORGE_LOCAL_APP_ADDRESSES="false"
  echo "Caddy is off: it is not running or not set up (see docs/development.md)"
fi

for tool in "${HOSTFORGE_RAILPACK_BIN}" "${HOSTFORGE_BUILDKIT_BIN}" docker; do
  if ! command -v "${tool}" >/dev/null 2>&1; then
    echo "error: required local deployment tool '${tool}' is not installed in WSL." >&2
    exit 1
  fi
done

cd "${ROOT_DIR}"
echo "starting HostForge backend on ${HOSTFORGE_LISTEN}"
echo "using local data dir: ${HOSTFORGE_DATA_DIR}"
echo "using Railpack ${HOSTFORGE_RAILPACK_VERSION} with BuildKit at ${HOSTFORGE_BUILDKIT_ADDRESS}"
echo "login username: admin"
echo "login password: ${HOSTFORGE_API_TOKEN}"
go run ./cmd/server
