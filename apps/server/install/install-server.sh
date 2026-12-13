#!/usr/bin/env bash
# Majarra on your own Linux server (P10-B5): one command installs the runtime, starts it as a
# locked-down system service and prints a one-time pairing text for the desktop app.
#
#   curl -fsSL https://github.com/ashayyan/majarra/releases/latest/download/install-server.sh | sudo bash
#   curl -fsSL .../install-server.sh | sudo bash -s -- --host my.server.example
#   curl -fsSL .../install-server.sh | sudo bash -s -- --uninstall
#
# Options:
#   --host HOST      the address your PC reaches this server at (default: this machine's main IP)
#   --port N         HTTPS port, 1024-65535 (default 47720)
#   --version TAG    a release tag instead of the latest release
#   --bundle FILE    install from a local majarra-server.tar.gz (its .sha256 must sit beside it)
#   --node FILE      use this Node 24 binary instead of downloading the official one
#   --pair           print a new pairing text for an installed server
#   --uninstall      stop and remove everything, the data included
set -euo pipefail

REPO="ashayyan/majarra"
APP_DIR="/opt/majarra"
DATA_DIR="/var/lib/majarra"
USER_NAME="majarra"
UNIT="majarra-server"
UNIT_FILE="/etc/systemd/system/${UNIT}.service"
WRAPPER="/usr/local/bin/majarra-server"
STATE="${APP_DIR}/install-state"
NODE_MAJOR="24"

HOST=""
PORT="47720"
VERSION=""
BUNDLE=""
NODE_BIN=""
ACTION="install"

say() { printf '%s\n' "$*"; }
fail() { printf 'majarra: %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --host) HOST="${2:?--host needs a value}"; shift 2 ;;
    --port) PORT="${2:?--port needs a value}"; shift 2 ;;
    --version) VERSION="${2:?--version needs a value}"; shift 2 ;;
    --bundle) BUNDLE="${2:?--bundle needs a value}"; shift 2 ;;
    --node) NODE_BIN="${2:?--node needs a value}"; shift 2 ;;
    --pair) ACTION="pair"; shift ;;
    --uninstall) ACTION="uninstall"; shift ;;
    -h|--help) sed -n '2,18p' "$0" 2>/dev/null || true; exit 0 ;;
    *) fail "unknown option $1" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || fail "run as root (sudo)"
command -v systemctl >/dev/null || fail "systemd is needed"
case "$PORT" in ''|*[!0-9]*) fail "--port must be a number" ;; esac
# The service holds no capabilities, so it cannot bind a port below 1024.
[ "$PORT" -ge 1024 ] && [ "$PORT" -le 65535 ] || fail "--port must be 1024-65535"
if [ -n "$HOST" ] && ! printf '%s' "$HOST" | grep -Eq '^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$|^\[[0-9A-Fa-f:.]+\]$'; then
  fail "--host is not a host name or address"
fi

default_host() {
  local ip
  ip="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i < NF; i++) if ($i == "src") { print $(i + 1); exit }}')" || true
  [ -n "$ip" ] || ip="$(hostname -I 2>/dev/null | awk '{print $1}')" || true
  printf '%s' "${ip:-127.0.0.1}"
}

print_pairing() {
  local host="$1" port="$2" text
  text="$("$WRAPPER" pair --host "$host" --port "$port")"
  say ""
  say "Majarra is running on this server. To pair it, open Majarra on your PC, go to"
  say "Settings > Your own server, and paste this text within 10 minutes (it works once):"
  say ""
  say "$text"
  say ""
  say "A new text any time: sudo majarra-server pair --host $host --port $port"
}

# An account named majarra that is not this service's own would be given the key vault: refuse.
is_service_user() {
  local entry home shell
  entry="$(getent passwd "$USER_NAME")" || return 1
  home="$(printf '%s' "$entry" | cut -d: -f6)"
  shell="$(printf '%s' "$entry" | cut -d: -f7)"
  [ "$home" = "$DATA_DIR" ] || return 1
  case "$shell" in */nologin|*/false) return 0 ;; *) return 1 ;; esac
}
uninstall() {
  local port=""
  if [ -f "$STATE" ]; then port="$(sed -n 's/^ufw_port=//p' "$STATE")"; fi
  systemctl disable --now "$UNIT" >/dev/null 2>&1 || true
  rm -f "$UNIT_FILE"
  systemctl daemon-reload
  systemctl reset-failed "$UNIT" >/dev/null 2>&1 || true
  if [ -n "$port" ] && command -v ufw >/dev/null; then ufw delete allow "${port}/tcp" >/dev/null 2>&1 || true; fi
  rm -f "$WRAPPER"
  rm -rf "$APP_DIR" "$DATA_DIR"
  if is_service_user; then
    userdel "$USER_NAME" >/dev/null 2>&1 || true
    if getent group "$USER_NAME" >/dev/null 2>&1; then groupdel "$USER_NAME" >/dev/null 2>&1 || true; fi
  fi
  say "Majarra was removed from this server, with its data. On your PC, remove the server under Settings > Your own server."
}

if [ "$ACTION" = "uninstall" ]; then uninstall; exit 0; fi

if [ "$ACTION" = "pair" ]; then
  [ -x "$WRAPPER" ] || fail "Majarra is not installed here"
  if [ -f "$STATE" ]; then PORT="$(sed -n 's/^port=//p' "$STATE")"; fi
  print_pairing "${HOST:-$(default_host)}" "$PORT"
  exit 0
fi

for tool in tar openssl sha256sum useradd runuser; do command -v "$tool" >/dev/null || fail "$tool is needed"; done
[ -n "$BUNDLE" ] && [ -n "$NODE_BIN" ] || command -v curl >/dev/null || fail "curl is needed"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

fetch() { curl -fsSL --proto '=https' --tlsv1.2 --retry 3 -o "$2" "$1"; }

# The runtime bundle, checked against its published SHA-256.
if [ -n "$BUNDLE" ]; then
  [ -f "$BUNDLE" ] && [ -f "${BUNDLE}.sha256" ] || fail "--bundle needs the file and its .sha256 beside it"
  cp "$BUNDLE" "$WORK/majarra-server.tar.gz"
  cp "${BUNDLE}.sha256" "$WORK/majarra-server.tar.gz.sha256"
else
  if [ -n "$VERSION" ]; then base="https://github.com/${REPO}/releases/download/${VERSION}"; else base="https://github.com/${REPO}/releases/latest/download"; fi
  fetch "${base}/majarra-server.tar.gz" "$WORK/majarra-server.tar.gz"
  fetch "${base}/majarra-server.tar.gz.sha256" "$WORK/majarra-server.tar.gz.sha256"
fi
(cd "$WORK" && sha256sum -c --status majarra-server.tar.gz.sha256) || fail "the download does not match its checksum"

# Node 24 from nodejs.org, checked against the release's SHASUMS256.txt.
if [ -z "$NODE_BIN" ]; then
  case "$(uname -m)" in
    x86_64) arch="x64" ;;
    aarch64|arm64) arch="arm64" ;;
    *) fail "this processor ($(uname -m)) is not supported" ;;
  esac
  node_base="https://nodejs.org/dist/latest-v${NODE_MAJOR}.x"
  fetch "${node_base}/SHASUMS256.txt" "$WORK/SHASUMS256.txt"
  node_tar="$(awk -v a="linux-${arch}.tar.xz" '$2 ~ a"$" {print $2; exit}' "$WORK/SHASUMS256.txt")"
  [ -n "$node_tar" ] || fail "no Node ${NODE_MAJOR} build for linux-${arch}"
  fetch "${node_base}/${node_tar}" "$WORK/${node_tar}"
  (cd "$WORK" && grep " ${node_tar}\$" SHASUMS256.txt | sha256sum -c --status) || fail "Node's download does not match its checksum"
  mkdir -p "$WORK/node"
  tar -xJf "$WORK/${node_tar}" -C "$WORK/node" --strip-components=1
  NODE_BIN="$WORK/node/bin/node"
fi
[ -x "$NODE_BIN" ] || fail "no Node binary at $NODE_BIN"
node_major="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
[ "$node_major" -ge "$NODE_MAJOR" ] || fail "Node ${NODE_MAJOR} or newer is needed (found ${node_major})"

if ! id "$USER_NAME" >/dev/null 2>&1; then
  useradd --system --user-group --home-dir "$DATA_DIR" --no-create-home --shell /usr/sbin/nologin "$USER_NAME"
elif ! is_service_user; then
  fail "an account named ${USER_NAME} already exists and is not Majarra's service account; remove or rename it first"
fi

systemctl stop "$UNIT" >/dev/null 2>&1 || true
port_open() { (exec 3<>"/dev/tcp/127.0.0.1/${PORT}") 2>/dev/null; }
port_open && fail "port ${PORT} is already used by another program; choose another with --port"
rm -rf "${APP_DIR}/app" "${APP_DIR}/node"
install -d -m 755 -o root -g root "$APP_DIR" "${APP_DIR}/app" "${APP_DIR}/node/bin"
tar -xzf "$WORK/majarra-server.tar.gz" -C "${APP_DIR}/app" --no-same-owner
install -m 755 -o root -g root "$NODE_BIN" "${APP_DIR}/node/bin/node"
install -d -m 700 -o "$USER_NAME" -g "$USER_NAME" "$DATA_DIR"

cat > "$WRAPPER" <<WRAP
#!/bin/sh
# Runs Majarra's server commands as its own user, on its own data.
[ "\$(id -u)" -eq 0 ] || { echo "majarra-server: run with sudo" >&2; exit 1; }
cd /
exec runuser -u ${USER_NAME} -- env MAJARRA_DATA=${DATA_DIR} ${APP_DIR}/node/bin/node ${APP_DIR}/app/majarra-server.cjs "\$@"
WRAP
chmod 755 "$WRAPPER"

"$WRAPPER" init >/dev/null

cat > "$UNIT_FILE" <<UNITEOF
[Unit]
Description=Majarra (your own server)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${USER_NAME}
Group=${USER_NAME}
Environment=MAJARRA_DATA=${DATA_DIR}
ExecStart=${APP_DIR}/node/bin/node ${APP_DIR}/app/majarra-server.cjs run --port ${PORT}
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=yes
CapabilityBoundingSet=
AmbientCapabilities=
ProtectSystem=strict
ReadWritePaths=${DATA_DIR}
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
ProtectClock=yes
ProtectHostname=yes
RestrictSUIDSGID=yes
RestrictNamespaces=yes
RestrictRealtime=yes
LockPersonality=yes
SystemCallArchitectures=native
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX

[Install]
WantedBy=multi-user.target
UNITEOF

# The firewall rule is removed on uninstall only when this installer added it.
old_ufw=""
if [ -f "$STATE" ]; then old_ufw="$(sed -n 's/^ufw_port=//p' "$STATE")"; fi
ufw_port=""
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q '^Status: active'; then
  added="$(LC_ALL=C ufw allow "${PORT}/tcp" 2>&1)" || fail "could not open port ${PORT} in ufw"
  case "$added" in *"Rule added"*) ufw_port="$PORT" ;; esac
  [ "$old_ufw" = "$PORT" ] && ufw_port="$PORT"
fi
if [ -n "$old_ufw" ] && [ "$old_ufw" != "$PORT" ] && command -v ufw >/dev/null; then
  ufw delete allow "${old_ufw}/tcp" >/dev/null 2>&1 || true
fi
{
  echo "port=${PORT}"
  if [ -n "$ufw_port" ]; then echo "ufw_port=${ufw_port}"; fi
} > "$STATE"

systemctl daemon-reload
systemctl enable --now "$UNIT" >/dev/null 2>&1
for _ in $(seq 1 30); do
  if systemctl is-active --quiet "$UNIT" && port_open; then break; fi
  sleep 1
done
systemctl is-active --quiet "$UNIT" && port_open || fail "the service did not start; see: journalctl -u ${UNIT}"

say "Installed Majarra $("$WRAPPER" version) as the ${UNIT} service on port ${PORT}."
print_pairing "${HOST:-$(default_host)}" "$PORT"
