#!/usr/bin/env bash
# The part of scripts/e2e-install.sh that runs as root inside the throwaway
# virtual machine. It changes the machine it runs on; never run it by hand.
set -euo pipefail

E2E=/srv/e2e
ENV_FILE=/etc/hostforge/hostforge.env
PASSWORD_FILE=/root/e2e-password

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

running() { [[ "$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" == true ]]; }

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
}

# install_hostforge runs the documented command on a terminal. Any question, or
# a long silence, fails. Only a release from before the generated password may
# ask for an admin secret. A printed password is kept for the check.
install_hostforge() {
  local command
  case "$1" in
    source) command="cat ${E2E}/bootstrap.sh | sudo bash -s -- --from-source" ;;
    release) command="curl -fsSL https://raw.githubusercontent.com/furious-fury/HostForge/main/scripts/bootstrap-ubuntu.sh | sudo bash" ;;
    *) fail "unknown install mode $1" ;;
  esac
  # In an `if`, a failure here would not stop the function by itself.
  python3 - "${command}" "$1" "${PASSWORD_FILE}" <<'PYTHON' || return 1
import os, pty, re, secrets, select, sys

command, mode, password_file = sys.argv[1:]
secret = secrets.token_hex(16).encode() + b"\n"

pid, terminal = pty.fork()
if pid == 0:
    os.execvp("bash", ["bash", "-o", "pipefail", "-c", command])

def give_up(reason):
    sys.exit("\nFAIL: " + reason)

recent = everything = b""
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
    everything += data
    recent = (recent + data)[-500:]
    if mode == "release" and re.search(rb"(Choose|Confirm) HostForge admin login secret[^\n]*: $", recent):
        os.write(terminal, secret)
        recent = b""
    elif re.search(rb"\([yY]/[nN]\) ?$|\[[yY]/[nN]\] ?$|login secret[^\n]*: $", recent):
        give_up("the installer asked an unexpected question")

status = os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1])
if status:
    give_up(f"the installer exited with status {status}")
password = re.search(rb"^ *Password: +(\S+?)\r*$", everything, re.M)
if password:
    with open(password_file, "wb") as out:
        out.write(password[1])
PYTHON
  [[ "$1" == release || -x /usr/local/bin/hostforge ]] || fail "there is no hostforge command"
  [[ "$1" == release || -s "${PASSWORD_FILE}" ]] || fail "the installer printed no password"
}

# check_login_link signs in with the link that the command prints.
check_login_link() {
  local link code
  link="$(/usr/local/bin/hostforge login | sed -n 's/^ *\(https:.*\)$/\1/p' | head -n1)"
  [[ "${link}" == "https://$(env_value HOSTFORGE_BOOTSTRAP_PUBLIC_IP)/login#"* ]] || fail "hostforge login printed no link to this server: ${link}"
  printf '{"code":"%s"}' "${link##*#}" >/root/e2e-code
  use_link() { status_of /auth/session -X POST -H 'Content-Type: application/json' --data @/root/e2e-code "$@"; }
  code="$(use_link --cookie-jar /root/e2e-link-cookies)"
  [[ "${code}" == 200 ]] || fail "the sign-in link got status ${code}, want 200"
  code="$(status_of /api/system/status --cookie /root/e2e-link-cookies)"
  [[ "${code}" == 200 ]] || fail "the API after the sign-in link got status ${code}, want 200"
  code="$(use_link)"
  [[ "${code}" == 401 ]] || fail "the sign-in link worked twice (status ${code}, want 401)"
  code="$(status_of /api/system/status --cookie /root/e2e-cookies)"
  [[ "${code}" == 401 ]] || fail "the sign-in link left another browser signed in"
}

# check_new_api_token replaces the token of scripts. The old one must stop, and a
# browser must stay signed in.
check_new_api_token() {
  local old="/root/e2e-old-token" code
  env_value HOSTFORGE_API_TOKEN | sed 's/^/Authorization: Bearer /' >"${old}"
  code="$(status_of /api/system/status -H "@${old}")"
  [[ "${code}" == 200 ]] || fail "the API token got status ${code}, want 200"
  sed 's/^HOSTFORGE_API_TOKEN=.*//' "${ENV_FILE}" | sed '/^$/d' | sort >/root/e2e-env-before
  /usr/local/bin/hostforge new-api-token >/dev/null
  for _ in $(seq 1 30); do
    [[ "$(status_of /api/version)" != 200 ]] || break
    sleep 1
  done
  code="$(status_of /api/system/status -H "@${old}")"
  [[ "${code}" == 401 ]] || fail "the old API token got status ${code}, want 401"
  code="$(env_value HOSTFORGE_API_TOKEN | sed 's/^/Authorization: Bearer /' | status_of /api/system/status -H @-)"
  [[ "${code}" == 200 ]] || fail "the new API token got status ${code}, want 200"
  code="$(status_of /api/system/status --cookie /root/e2e-link-cookies)"
  [[ "${code}" == 200 ]] || fail "a new API token signed the browser out (status ${code})"
  sed 's/^HOSTFORGE_API_TOKEN=.*//' "${ENV_FILE}" | sed '/^$/d' | sort | cmp -s - /root/e2e-env-before || fail "a new API token changed other settings"
}

# check_metadata_block puts a server on the metadata address behind this machine,
# where a cloud provider has it. A container must reach only its other port.
check_metadata_block() {
  local image url=http://169.254.169.254
  image="$(docker image ls -q moby/buildkit | head -n1)"
  from_container() { docker run --rm --entrypoint wget "${image}" -q -T 5 -O /dev/null "$1"; }
  systemctl is-enabled --quiet hostforge-block-metadata || fail "the block of the metadata address does not start at boot"
  ip netns add e2e-cloud
  ip link add e2e-cloud type veth peer name eth0 netns e2e-cloud
  ip address add 169.254.169.1/24 dev e2e-cloud
  ip link set e2e-cloud up
  ip -n e2e-cloud address add 169.254.169.254/24 dev eth0
  ip -n e2e-cloud link set eth0 up
  systemd-run --quiet --collect --unit e2e-cloud ip netns exec e2e-cloud \
    sh -c 'cd /srv/e2e && python3 -m http.server 8081 & cd /srv/e2e && exec python3 -m http.server 80'
  for _ in $(seq 1 20); do
    ! curl -s -m 2 -o /dev/null "${url}" || ! curl -s -m 2 -o /dev/null "${url}:8081" || break
    sleep 0.5
  done
  curl -s -m 5 -o /dev/null "${url}" || fail "the test server for the metadata address does not answer"
  from_container "${url}:8081" || fail "a container cannot reach the test server at all"
  ! from_container "${url}" 2>/dev/null || fail "a container reaches the metadata address"
  systemctl stop e2e-cloud
  ip netns delete e2e-cloud
  ip link delete e2e-cloud 2>/dev/null || true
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
  # Secrets come from a file, so they stay out of the process list. The password
  # of the first install must still work after a reinstall over kept data.
  if [[ -s "${PASSWORD_FILE}" ]]; then
    code="$(env_value HOSTFORGE_API_TOKEN | sed 's/^/Authorization: Bearer /' | status_of /auth/session -X POST -H @-)"
    [[ "${code}" == 403 ]] || fail "the admin secret got status ${code} beside a password, want 403"
    code="$(printf '{"password":"%s"}' "$(<"${PASSWORD_FILE}")" | status_of /auth/session -X POST -H 'Content-Type: application/json' --data @- --cookie-jar /root/e2e-cookies)"
  else
    code="$(env_value HOSTFORGE_API_TOKEN | sed 's/^/Authorization: Bearer /' | status_of /auth/session -X POST -H @- --cookie-jar /root/e2e-cookies)"
  fi
  [[ "${code}" == 200 ]] || fail "the password or admin secret got status ${code}, want 200"
  code="$(status_of /api/system/status --cookie /root/e2e-cookies)"
  [[ "${code}" == 200 ]] || fail "the API with a session got status ${code}, want 200"
  if [[ -x /usr/local/bin/hostforge ]]; then
    check_login_link
  fi
  if grep -q new-api-token /usr/local/bin/hostforge 2>/dev/null; then
    check_new_api_token
    check_metadata_block
  fi

  [[ "$(stat -c '%U:%G %a' "${ENV_FILE}")" == "root:hostforge 640" ]] || fail "${ENV_FILE} is not private"
  ufw status | grep -q '^Status: active' || fail "the firewall is off"
  ufw status | grep -q '^80/tcp' || fail "the firewall blocks HTTP, which sslip.io addresses need"
  # Everything that listens beyond loopback must be SSH, Caddy, or the
  # database gateway once a phase below has started one.
  listeners="$(ss -H -ltnp | awk '$4 !~ /^(127\.|\[::1\])/' | grep -v '"caddy"\|"sshd"\|:22 ' || true)"
  if running e2e-gateway; then
    listeners="$(grep -v ':5432 ' <<<"${listeners}" || true)"
  fi
  [[ -z "${listeners}" ]] || fail "unexpected public listeners: ${listeners}"

  [[ "${1:-}" != --no-deploy ]] || return 0
  # The deploys below keep their records in a database of their own. A running
  # HostForge would not find their images in its database, and would delete them
  # as leftovers. Two HostForges never share a server, so it stops meanwhile.
  systemctl stop hostforge-server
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
  systemctl start hostforge-server
}

# deploy_leftovers starts what a used server has: an application, a database
# with its volume, and the database gateway, labelled the way HostForge labels
# them. It also starts a container and volume that are not HostForge's.
deploy_leftovers() {
  local image managed="dev.hostforge.managed=true" type="dev.hostforge.resource-type"
  image="$(docker image ls -q moby/buildkit | head -n1)"
  start() { docker run -d --init --restart unless-stopped --entrypoint sleep "$@" "${image}" infinity >/dev/null; }
  docker volume create --label "${managed}" --label "${type}=database-volume" hostforge-db-e2e >/dev/null
  docker network create --label "${managed}" --label "${type}=environment-network" hostforge-env-e2e >/dev/null
  start --name e2e-app --label "${managed}" --label "${type}=application-container" --network hostforge-env-e2e
  start --name e2e-database --label "${managed}" --label "${type}=database-container" -v hostforge-db-e2e:/data
  start --name e2e-gateway --label "${managed}" --label "${type}=database-gateway-container" \
    --label dev.hostforge.database-gateway-engine=postgresql -p 5432:5432
  start --name unrelated -v unrelated-data:/data
  docker tag "${image}" hostforge/e2e:leftover
  docker exec e2e-database sh -c 'echo precious >/data/file'
  sqlite3 /var/lib/hostforge/hostforge.db 'SELECT hex(canary_ct) FROM encryption_canary' >/root/e2e-canary
}

uninstall() {
  cd /opt/hostforge
  ./scripts/uninstall.sh --yes "$@" 2>&1 | tee /root/e2e-uninstall.log
}

problems=0
problem() {
  echo "FAIL: $*" >&2
  problems=$((problems + 1))
}

# check_removed holds for every uninstall: HostForge itself is gone, and
# nothing that belongs to someone else is broken.
check_removed() {
  local path
  for path in /etc/systemd/system/hostforge-server.service /etc/systemd/system/buildkitd.service \
    /etc/systemd/system/hostforge-block-metadata.service \
    /usr/local/bin/hostforge-server /usr/local/bin/hostforge /usr/local/bin/railpack /usr/local/bin/buildctl \
    /opt/hostforge; do
    [[ ! -e "${path}" ]] || problem "${path} is still there"
  done
  [[ -z "$(ss -H -ltn 'sport = :8080')" ]] || problem "something still listens on 8080"
  running unrelated || problem "a container that is not HostForge's was stopped"
  docker volume inspect unrelated-data >/dev/null 2>&1 || problem "a volume that is not HostForge's is gone"
  grep -q precious "$(docker volume inspect -f '{{.Mountpoint}}' hostforge-db-e2e 2>/dev/null)/file" 2>/dev/null ||
    problem "the database volume is gone"
  if curl -sk --max-time 5 -o /dev/null "https://$(curl -4fsS https://api.ipify.org)/"; then
    problem "Caddy still serves the HostForge address"
  fi
  systemctl restart caddy || problem "Caddy no longer starts"
  ! iptables -S DOCKER-USER 2>/dev/null | grep -q 169.254.169.254 || problem "the firewall rule of HostForge is still there"
}

check_uninstalled() {
  check_removed
  for path in /etc/hostforge /var/lib/hostforge /etc/caddy/hostforge.d; do
    [[ ! -e "${path}" ]] || problem "${path} is still there"
  done
  ! getent passwd hostforge >/dev/null || problem "the hostforge user is still there"
  [[ -z "$(docker ps -aq --filter label=dev.hostforge.managed=true)" ]] || problem "HostForge containers are still there"
  [[ -z "$(docker network ls -q --filter label=dev.hostforge.managed=true)" ]] || problem "HostForge networks are still there"
  [[ -z "$(docker image ls -q --filter 'reference=hostforge/*')" ]] || problem "images of deployed applications are still there"
  grep -q hostforge-db-e2e /root/e2e-uninstall.log || problem "uninstall did not name the database volume it kept"
  [[ "${problems}" -eq 0 ]]
}

# With --keep-data, everything a later install needs to carry on must stay.
check_kept() {
  check_removed
  grep -q '^HOSTFORGE_ENV_ENCRYPTION_KEY=.' "${ENV_FILE}" || problem "the key that decrypts the kept data is gone"
  cmp -s /root/e2e-canary <(sqlite3 /var/lib/hostforge/hostforge.db 'SELECT hex(canary_ct) FROM encryption_canary') ||
    problem "the kept database changed or is gone"
  [[ "$(stat -c %U /var/lib/hostforge/hostforge.db)" == hostforge ]] || problem "the kept data has no owner"
  for name in e2e-app e2e-database e2e-gateway; do
    running "${name}" || problem "${name} was stopped"
  done
  [[ "${problems}" -eq 0 ]]
}

# install_crashing installs over kept data with the wrong encryption key, so
# HostForge exits at every start. The installer must say so and show why. The
# right key is put back, for the install that follows.
install_crashing() {
  local log=/root/e2e-crashing.log
  cp -p "${ENV_FILE}" /root/e2e-kept-env
  sed -i "s|^HOSTFORGE_ENV_ENCRYPTION_KEY=.*|HOSTFORGE_ENV_ENCRYPTION_KEY=$(openssl rand -base64 32)|" "${ENV_FILE}"
  if (install_hostforge source) >"${log}" 2>&1; then
    problem "the installer reported success although HostForge does not start"
  fi
  ! grep -q 'HostForge is available' "${log}" || problem "the installer called a crashing HostForge available"
  grep -q 'error: HostForge is installed but does not answer' "${log}" || problem "the installer did not say that HostForge does not answer"
  grep -q 'HOSTFORGE_ENV_ENCRYPTION_KEY does not match' "${log}" || problem "the installer did not show why HostForge does not start"
  cp -p /root/e2e-kept-env "${ENV_FILE}"
  if [[ "${problems}" -ne 0 ]]; then
    tail -n 25 "${log}"
    return 1
  fi
}

# update_stopped runs the documented update while HostForge is down, which is
# when an operator needs an update or a rollback most.
update_stopped() {
  systemctl stop hostforge-server
  if ! hostforge update >/root/e2e-update.log 2>&1; then
    tail -n 25 /root/e2e-update.log
    fail "the update failed while HostForge was down"
  fi
  [[ "$(status_of /api/version)" == 200 ]] || fail "HostForge does not answer after the update"
}

# restore_snapshot takes a snapshot, changes the database, and restores it with
# the documented command. The change must be gone and HostForge must answer.
restore_snapshot() {
  local db=/var/lib/hostforge/hostforge.db snapshot=/root/e2e-snapshot.sqlite
  rm -f "${snapshot}"
  sqlite3 "${db}" "VACUUM INTO '${snapshot}'"
  sqlite3 "${db}" "INSERT INTO applications(id,name,created_at,updated_at) VALUES('e2e-late','late','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')"
  if ! (cd /opt/hostforge && HF_CONFIRM_CONTROL_PLANE_RESTORE=RESTORE ./scripts/control-plane-restore.sh "${snapshot}") >/root/e2e-restore.log 2>&1; then
    tail -n 25 /root/e2e-restore.log
    fail "restoring a snapshot failed"
  fi
  [[ "$(sqlite3 "${db}" "SELECT count(*) FROM applications WHERE id='e2e-late'")" == 0 ]] || fail "the restore did not bring the snapshot back"
  for _ in $(seq 1 15); do
    [[ "$(status_of /api/version)" == 200 ]] && return
    sleep 1
  done
  fail "HostForge does not answer after the restore"
}

case "${1:-}" in
  prepare) prepare ;;
  install) install_hostforge "${2:-}" ;;
  check) check "${@:2}" ;;
  update_stopped) update_stopped ;;
  restore_snapshot) restore_snapshot ;;
  deploy_leftovers) deploy_leftovers ;;
  uninstall) uninstall "${@:2}" ;;
  check_uninstalled) check_uninstalled ;;
  check_kept) check_kept ;;
  install_crashing) install_crashing ;;
  *) fail "unknown phase ${1:-}" ;;
esac
