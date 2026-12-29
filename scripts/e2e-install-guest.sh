#!/usr/bin/env bash
# The part of scripts/e2e-install.sh that runs as root inside the throwaway
# virtual machine. It changes the machine it runs on; never run it by hand.
set -euo pipefail

E2E=/srv/e2e
SECRET_FILE=/root/e2e-admin-secret
ENV_FILE=/etc/hostforge/hostforge.env

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

if [[ ! -d "${E2E}/hostforge.git" ]]; then
  fail "not inside the virtual machine of scripts/e2e-install.sh"
fi

env_value() { sed -n "s/^$1=//p" "${ENV_FILE}" | tail -n1; }

# https PATH [curl options] calls HostForge through its public HTTPS address.
# The certificate comes from Caddy's own CA, so it is not verified.
https() {
  local path="$1"
  shift
  curl --silent --show-error --insecure --max-time 20 "$@" "https://$(env_value HOSTFORGE_BOOTSTRAP_PUBLIC_IP)${path}"
}

status_of() { https "$@" --output /dev/null --write-out '%{http_code}'; }

prepare() {
  cloud-init status --wait >/dev/null || true
  # Ubuntu's background updates hold the apt lock at random moments. That
  # would make this test fail at random, so they are off here.
  systemctl disable --now apt-daily.timer apt-daily-upgrade.timer unattended-upgrades >/dev/null 2>&1
  # A source install clones from GitHub. Point that address at the checkout
  # under test.
  cat >/etc/gitconfig <<CONFIG
[url "file://${E2E}/hostforge.git"]
    insteadOf = https://github.com/furious-fury/HostForge.git
[safe]
    directory = *
CONFIG
  # A real server owns its public address. This machine sits behind NAT, so
  # it is given the address, and calls to it stay inside.
  cat >/etc/systemd/system/e2e-public-ip.service <<UNIT
[Unit]
Before=caddy.service
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/sbin/ip address replace $(curl -4fsS https://api.ipify.org)/32 dev lo
[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable --now e2e-public-ip.service
  head -c 18 /dev/urandom | base64 >"${SECRET_FILE}"
}

# install_hostforge runs the documented command on a terminal and types the
# admin secret when asked. Any other question, or a long silence, fails.
install_hostforge() {
  local command
  case "$1" in
    source) command="cat ${E2E}/bootstrap.sh | sudo bash -s -- --from-source" ;;
    release) command="curl -fsSL https://raw.githubusercontent.com/furious-fury/HostForge/main/scripts/bootstrap-ubuntu.sh | sudo bash" ;;
    *) fail "unknown install mode $1" ;;
  esac
  python3 - "${command}" "${SECRET_FILE}" <<'PYTHON'
import os, pty, re, select, sys

command, secret_file = sys.argv[1:]
secret = open(secret_file, "rb").read().strip() + b"\n"
answers = [b"Choose HostForge admin login secret", b"Confirm HostForge admin login secret"]

pid, terminal = pty.fork()
if pid == 0:
    os.execvp("bash", ["bash", "-o", "pipefail", "-c", command])

def give_up(reason):
    sys.exit("\nFAIL: " + reason)

recent = b""
while True:
    if not select.select([terminal], [], [], 420)[0]:
        give_up("the installer printed nothing for 7 minutes")
    try:
        data = os.read(terminal, 65536)
    except OSError:
        data = b""
    if not data:
        break
    sys.stdout.buffer.write(data)
    sys.stdout.buffer.flush()
    recent = (recent + data)[-500:]
    if answers and re.search(re.escape(answers[0]) + rb"[^\n]*: $", recent):
        answers.pop(0)
        os.write(terminal, secret)
        recent = b""
    elif re.search(rb"\([yY]/[nN]\) ?$|\[[yY]/[nN]\] ?$", recent):
        give_up("the installer asked an unexpected question")

status = os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1])
if status:
    give_up(f"the installer exited with status {status}")
if answers:
    give_up("the installer never asked for the admin secret")
PYTHON
}

check() {
  local ready=0 code unit listeners
  for _ in $(seq 1 60); do
    if [[ "$(status_of /api/version 2>/dev/null)" == 200 ]]; then
      ready=1
      break
    fi
    sleep 2
  done
  [[ "${ready}" -eq 1 ]] || fail "HostForge does not answer over HTTPS"

  for unit in hostforge-server caddy docker buildkitd fail2ban; do
    systemctl is-active --quiet "${unit}" || fail "${unit} is not running"
    systemctl is-enabled --quiet "${unit}" || fail "${unit} does not start at boot"
  done

  echo "version: $(https /api/version)"
  https / | grep -q '<div id="root"' || fail "the web UI is not served"

  code="$(status_of /auth/session -X POST -H 'Authorization: Bearer wrong-secret-wrong-secret')"
  [[ "${code}" == 401 ]] || fail "a wrong admin secret got status ${code}, want 401"
  code="$(status_of /api/system/status)"
  [[ "${code}" == 401 ]] || fail "the API without a session got status ${code}, want 401"
  # The header comes from a file, so the secret stays out of the process list.
  code="$(sed 's/^/Authorization: Bearer /' "${SECRET_FILE}" | status_of /auth/session -X POST -H @- --cookie-jar /root/e2e-cookies)"
  [[ "${code}" == 200 ]] || fail "the admin secret got status ${code}, want 200"
  code="$(status_of /api/system/status --cookie /root/e2e-cookies)"
  [[ "${code}" == 200 ]] || fail "the API with a session got status ${code}, want 200"

  [[ "$(stat -c '%U:%G %a' "${ENV_FILE}")" == "root:hostforge 640" ]] || fail "${ENV_FILE} is not private"
  ufw status | grep -q '^Status: active' || fail "the firewall is off"
  # Everything that listens beyond loopback must be SSH or Caddy.
  listeners="$(ss -H -ltnp | awk '$4 !~ /^(127\.|\[::1\])/' | grep -v '"caddy"\|"sshd"\|:22 ' || true)"
  [[ -z "${listeners}" ]] || fail "unexpected public listeners: ${listeners}"

  # Two real deploys, as the service user, with the configuration and the
  # build tools that the installer set up.
  rm -rf /var/lib/hostforge/e2e
  if ! systemd-run --quiet --wait --pipe -p User=hostforge -p Group=hostforge \
    -p EnvironmentFile="${ENV_FILE}" -p WorkingDirectory="${E2E}" \
    -E HOSTFORGE_E2E_ROOT=/var/lib/hostforge/e2e \
    "${E2E}/deploy.test" -test.v -test.timeout 10m -test.run '^TestDeployEndToEnd$' >/root/e2e-deploy.log 2>&1; then
    tail -n 60 /root/e2e-deploy.log
    fail "a real deploy with the installed tools failed"
  fi
  grep -q '^--- PASS: TestDeployEndToEnd' /root/e2e-deploy.log || fail "the deploy test did not run"
  rm -rf /var/lib/hostforge/e2e
}

case "${1:-}" in
  prepare) prepare ;;
  install) install_hostforge "${2:-}" ;;
  check) check ;;
  *) fail "unknown phase ${1:-}" ;;
esac
