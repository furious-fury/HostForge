#!/usr/bin/env bash
# Installs HostForge on a clean Ubuntu 24.04 virtual machine, the way an
# operator does, and checks that it works. CI runs this same script.
#
#   scripts/e2e-install.sh source    # this checkout, built on the machine;
#                                    # also uninstalls and installs again
#   scripts/e2e-install.sh release   # the public command and latest release
#
# Needs Linux x86_64 with /dev/kvm (WSL works), git, curl, and a Docker daemon
# this user can reach; Docker runs the virtual machine. Root is not needed. Set
# GO=/path/to/go if go is not on PATH.
#
# Everything happens inside the virtual machine, which is removed on exit. Only
# the Ubuntu image stays, in ~/.cache/hostforge-e2e. Set E2E_KEEP=1 to keep the
# virtual machine for a closer look.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
GO="${GO:-go}"
MODE="${1:-source}"
case "${MODE}" in
  source|release) ;;
  *)
    echo "usage: $0 [source|release]" >&2
    exit 2
    ;;
esac
if [[ "$(uname -sm)" != "Linux x86_64" || ! -e /dev/kvm ]]; then
  echo "error: this test needs Linux x86_64 with /dev/kvm" >&2
  exit 1
fi

IMAGE_URL="https://cloud-images.ubuntu.com/releases/noble/release"
IMAGE_NAME="ubuntu-24.04-server-cloudimg-amd64.img"
CACHE="${XDG_CACHE_HOME:-${HOME:?}/.cache}/hostforge-e2e"
QEMU_IMAGE="hostforge-e2e-qemu"

ROOT="$(mktemp -d "${TMPDIR:-/tmp}/hostforge-install.XXXXXXXX")"
VM="$(basename "${ROOT}")"

# guest runs a command as root in the virtual machine.
guest() {
  docker exec -i "${VM}" ssh -i /vm/key -p 2222 \
    -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR \
    -o ConnectTimeout=5 -o ServerAliveInterval=15 ubuntu@127.0.0.1 sudo "$@"
}

phase() {
  local started=${SECONDS}
  echo "==> $*"
  guest bash /srv/e2e/guest.sh "$@" </dev/null
  echo "==> $* passed in $((SECONDS - started))s"
}

cleanup() {
  local status=$?
  if [[ "${status}" -ne 0 ]]; then
    echo "--- service logs from the virtual machine ---"
    guest journalctl --no-pager -n 60 -u hostforge-server -u caddy -u buildkitd 2>&1 </dev/null ||
      docker exec "${VM}" tail -n 60 /vm/console.log 2>&1 || true
  fi
  if [[ "${E2E_KEEP:-0}" -eq 1 ]]; then
    echo "kept ${VM}; remove it with: docker rm -fv ${VM}"
  else
    docker rm -fv "${VM}" >/dev/null 2>&1 || true
  fi
  rm -rf "${ROOT:?}"
  exit "${status}"
}
trap cleanup EXIT

echo "==> Preparing the Ubuntu image"
mkdir -p "${CACHE}"
expected="$(curl -fsSL --retry 3 "${IMAGE_URL}/SHA256SUMS" | awk -v f="*${IMAGE_NAME}" '$2==f{print $1}')"
if [[ -z "${expected}" ]]; then
  echo "error: ${IMAGE_NAME} is not listed in ${IMAGE_URL}/SHA256SUMS" >&2
  exit 1
fi
image="${CACHE}/${expected}.img"
if [[ ! -f "${image}" ]]; then
  download="$(mktemp "${CACHE}/download.XXXXXXXX")"
  curl -fsSL --retry 3 -o "${download}" "${IMAGE_URL}/${IMAGE_NAME}"
  if ! echo "${expected}  ${download}" | sha256sum --check --status; then
    rm -f "${download}"
    echo "error: ${IMAGE_NAME} checksum mismatch" >&2
    exit 1
  fi
  chmod 0644 "${download}"
  mv "${download}" "${image}"
fi

echo "==> Packing this checkout"
mkdir -p "${ROOT}/e2e" "${ROOT}/objects"
cp scripts/e2e-install-guest.sh "${ROOT}/e2e/guest.sh"
cp scripts/bootstrap-ubuntu.sh "${ROOT}/e2e/bootstrap.sh"
cp -r internal/services/testdata "${ROOT}/e2e/testdata"
CGO_ENABLED=0 "${GO}" test -c -tags e2e -o "${ROOT}/e2e/deploy.test" ./internal/services
# A commit of the working tree, uncommitted changes included. The temporary
# index and object directory leave the real repository untouched.
git init -q --bare -b main "${ROOT}/e2e/hostforge.git"
(
  objects="$(git rev-parse --path-format=absolute --git-path objects)"
  index="$(git rev-parse --path-format=absolute --git-path index)"
  export GIT_INDEX_FILE="${ROOT}/index" GIT_OBJECT_DIRECTORY="${ROOT}/objects"
  export GIT_ALTERNATE_OBJECT_DIRECTORIES="${objects}"
  export GIT_AUTHOR_NAME=e2e GIT_AUTHOR_EMAIL=e2e@localhost
  export GIT_COMMITTER_NAME=e2e GIT_COMMITTER_EMAIL=e2e@localhost
  cp "${index}" "${GIT_INDEX_FILE}"
  git add -A
  commit="$(git commit-tree -m "working tree" "$(git write-tree)")"
  git push -q "${ROOT}/e2e/hostforge.git" "${commit}:refs/heads/main"
)

echo "==> Starting the virtual machine"
docker build -q -t "${QEMU_IMAGE}" - >/dev/null <<'DOCKERFILE'
FROM alpine:3.22
RUN apk add --no-cache openssh-client openssh-keygen qemu-img qemu-system-x86_64 xorriso
DOCKERFILE
docker run -d --name "${VM}" --device /dev/kvm -v "${image}:/ubuntu.img:ro" "${QEMU_IMAGE}" sh -euc '
  mkdir -p /vm/seed
  ssh-keygen -q -t ed25519 -N "" -f /vm/key
  echo "instance-id: hostforge-e2e" >/vm/seed/meta-data
  printf "#cloud-config\nssh_authorized_keys:\n  - %s\n" "$(cat /vm/key.pub)" >/vm/seed/user-data
  xorriso -as mkisofs -quiet -V cidata -J -r -o /vm/seed.iso /vm/seed
  qemu-img create -q -f qcow2 -b /ubuntu.img -F qcow2 /vm/disk.qcow2 40G
  exec qemu-system-x86_64 -enable-kvm -cpu host -smp 4 -m 6144 \
    -display none -serial file:/vm/console.log \
    -drive file=/vm/disk.qcow2,if=virtio -drive file=/vm/seed.iso,if=virtio,format=raw \
    -nic user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:2222-:22
' >/dev/null

# wait_for_boot returns once the machine answers with a boot id other than $1.
wait_for_boot() {
  local previous="${1:-}" current
  for _ in $(seq 1 60); do
    if current="$(guest cat /proc/sys/kernel/random/boot_id 2>/dev/null </dev/null)" && [[ "${current}" != "${previous}" ]]; then
      return
    fi
    sleep 3
  done
  echo "error: the virtual machine did not start" >&2
  return 1
}

reboot_guest() {
  local boot_id
  echo "==> Rebooting"
  boot_id="$(guest cat /proc/sys/kernel/random/boot_id </dev/null)"
  guest systemctl reboot </dev/null || true
  wait_for_boot "${boot_id}"
}

wait_for_boot
tar -C "${ROOT}" -cf - e2e | guest tar -C /srv --no-same-owner -xf -

phase prepare
phase install "${MODE}"
phase check
reboot_guest
phase check

# The release keeps its own scripts, so a fix here cannot reach it before
# the next release. Only this checkout is held to these checks.
if [[ "${MODE}" == source ]]; then
  phase update_stopped
  phase restore_snapshot
  phase deploy_leftovers
  phase uninstall --keep-data
  phase check_kept
  phase install_crashing
  phase install source
  # The build tools get their full check after the second reinstall.
  phase check --no-deploy
  phase uninstall
  phase check_uninstalled
  phase install source
  phase check
fi
echo "==> All install checks passed"
