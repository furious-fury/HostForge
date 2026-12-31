#!/usr/bin/env bash
# Runs the end-to-end deploy tests: real deploys, good and bad, through a real
# BuildKit, Docker daemon and Caddy. CI runs this same script.
#
#   scripts/e2e-deploy.sh
#
# Needs Linux x86_64 (WSL works), Go, git, curl, and a Docker daemon this user
# can reach. Root is not needed. Set GO=/path/to/go if go is not on PATH.
#
# It starts its own BuildKit container, so a buildkitd already running on the
# machine is left alone, and removes everything it created on exit.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
GO="${GO:-go}"

if [[ "$(uname -sm)" != "Linux x86_64" ]]; then
  echo "error: this test needs Linux x86_64" >&2
  exit 1
fi

# The builder pins come from the bootstrapper, so this always tests the
# versions a real server installs.
pin() {
  local value
  value="$(sed -n "s/^$1=\"\(.*\)\"\r\{0,1\}$/\1/p" scripts/bootstrap-ubuntu.sh)"
  if [[ -z "${value}" ]]; then
    echo "error: $1 not found in scripts/bootstrap-ubuntu.sh" >&2
    return 1
  fi
  printf '%s' "${value}"
}
RAILPACK_VERSION="$(pin RAILPACK_VERSION)"
BUILDKIT_IMAGE="$(pin BUILDKIT_IMAGE)"
RAILPACK_FRONTEND="$(pin RAILPACK_FRONTEND)"

# Checksum of the release archive for the pinned Railpack version. Update it
# whenever RAILPACK_VERSION changes in the bootstrapper.
RAILPACK_SHA256="e8bffc181c13e68c1c78ec618f1418e60b1602ec548f3ec1054996394ce0f06a"

# The bootstrapper installs whatever Caddy is current, so there is no pin to
# share. This is the release the routing test runs against.
CADDY_VERSION="2.11.9"
CADDY_SHA256="5b8cb7faf8726a2028ad96a66e54e6e81e8f361bc6175e5d22bbd997cc5177fb"

ROOT="$(mktemp -d "${TMPDIR:-/tmp}/hostforge-e2e.XXXXXXXX")"
BUILDKIT_CONTAINER="$(basename "${ROOT}")-buildkitd"
# A HostForge on this machine may use the shared network. Remove it only if
# these tests created it.
HAD_SHARED_NETWORK="$(docker network ls -q --filter name='^hostforge-shared$')"

cleanup() {
  local status=$?
  if [[ "${status}" -ne 0 ]]; then
    echo "--- buildkitd log (last 50 lines) ---"
    docker logs --tail 50 "${BUILDKIT_CONTAINER}" 2>&1 || true
  fi
  docker rm -fv "${BUILDKIT_CONTAINER}" >/dev/null 2>&1 || true
  if [[ -z "${HAD_SHARED_NETWORK}" ]]; then
    docker network rm hostforge-shared >/dev/null 2>&1 || true
  fi
  rm -rf "${ROOT}"
  exit "${status}"
}
trap cleanup EXIT

mkdir -p "${ROOT}/bin" "${ROOT}/run" "${ROOT}/download"

echo "==> Installing Railpack ${RAILPACK_VERSION}"
archive="${ROOT}/download/railpack.tar.gz"
curl -fsSL --retry 3 -o "${archive}" \
  "https://github.com/railwayapp/railpack/releases/download/${RAILPACK_VERSION}/railpack-${RAILPACK_VERSION}-x86_64-unknown-linux-musl.tar.gz"
if ! echo "${RAILPACK_SHA256}  ${archive}" | sha256sum --check --status; then
  echo "error: Railpack ${RAILPACK_VERSION} checksum mismatch; if the version was bumped, update RAILPACK_SHA256 in this script" >&2
  exit 1
fi
tar -xzf "${archive}" -C "${ROOT}/bin" railpack

echo "==> Installing Caddy ${CADDY_VERSION}"
archive="${ROOT}/download/caddy.tar.gz"
curl -fsSL --retry 3 -o "${archive}" \
  "https://github.com/caddyserver/caddy/releases/download/v${CADDY_VERSION}/caddy_${CADDY_VERSION}_linux_amd64.tar.gz"
if ! echo "${CADDY_SHA256}  ${archive}" | sha256sum --check --status; then
  echo "error: Caddy ${CADDY_VERSION} checksum mismatch" >&2
  exit 1
fi
tar -xzf "${archive}" -C "${ROOT}/bin" caddy

echo "==> Starting BuildKit"
docker run -d --name "${BUILDKIT_CONTAINER}" --privileged \
  -v "${ROOT}/run:/run/buildkit" \
  "${BUILDKIT_IMAGE}" --addr unix:///run/buildkit/buildkitd.sock >/dev/null

# Same shape as the bootstrapper's buildctl wrapper: the client runs in a
# container and sees the build inputs through a read-only mount.
cat >"${ROOT}/bin/buildctl" <<WRAPPER
#!/bin/sh
exec docker run --rm --entrypoint buildctl -v "${ROOT}/run:/run/buildkit" -v "${ROOT}:${ROOT}:ro" ${BUILDKIT_IMAGE} "\$@"
WRAPPER
chmod 0755 "${ROOT}/bin/buildctl"

ready=0
for _ in $(seq 1 30); do
  if "${ROOT}/bin/buildctl" --addr unix:///run/buildkit/buildkitd.sock debug workers >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done
if [[ "${ready}" -ne 1 ]]; then
  echo "error: BuildKit did not become ready" >&2
  exit 1
fi

echo "==> Running the end-to-end deploy tests"
export HOSTFORGE_E2E_ROOT="${ROOT}"
export HOSTFORGE_RAILPACK_ENABLED=true
export HOSTFORGE_RAILPACK_BIN="${ROOT}/bin/railpack"
export HOSTFORGE_RAILPACK_VERSION="${RAILPACK_VERSION}"
export HOSTFORGE_RAILPACK_FRONTEND_IMAGE="${RAILPACK_FRONTEND}"
export HOSTFORGE_CADDY_BIN="${ROOT}/bin/caddy"
export HOSTFORGE_BUILDKIT_BIN="${ROOT}/bin/buildctl"
export HOSTFORGE_BUILDKIT_ADDRESS=unix:///run/buildkit/buildkitd.sock
export HOSTFORGE_RAILPACK_ARTIFACTS_DIR="${ROOT}/data/railpack"
# Lower than the 10 GiB default, so a small CI runner does not fail the test.
export HOSTFORGE_RAILPACK_MIN_FREE_DISK_BYTES=1073741824
# Static, like a release: the test program runs in a container without libraries.
CGO_ENABLED=0 "${GO}" test -tags e2e -count=1 -timeout 18m -v -run 'EndToEnd$' ./internal/services
