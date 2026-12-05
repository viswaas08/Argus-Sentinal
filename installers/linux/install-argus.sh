#!/usr/bin/env bash
set -euo pipefail

ENROLLMENT_CODE=""
RELEASE_URL=""
EXPECTED_SHA256=""
INSTALL_DIR="/opt/argus-agent"
CONFIG_DIR="/etc/argus-agent"
DATA_DIR="/var/lib/argus-agent"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --enrollment-code) ENROLLMENT_CODE="$2"; shift 2 ;;
    --release-url) RELEASE_URL="$2"; shift 2 ;;
    --sha256) EXPECTED_SHA256="$2"; shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

if [[ $EUID -ne 0 ]]; then
  echo "Error: run with sudo or as root." >&2
  exit 1
fi

if [[ -z "$ENROLLMENT_CODE" || -z "$RELEASE_URL" || -z "$EXPECTED_SHA256" ]]; then
  echo "Usage: sudo bash install-argus.sh --enrollment-code CODE --release-url URL --sha256 HASH" >&2
  exit 1
fi

# Detect distribution
if [[ -r /etc/os-release ]]; then
  # shellcheck disable=SC1091
  source /etc/os-release
  case "${ID:-}" in
    ubuntu|debian) echo "Detected supported OS: ${PRETTY_NAME:-$ID}" ;;
    *) echo "Unsupported distribution: ${ID:-unknown}. Ubuntu LTS and Debian stable are supported." >&2; exit 1 ;;
  esac
fi

ARCH="$(uname -m)"
echo "Architecture: $ARCH"

TMP_ARCHIVE="$(mktemp /tmp/argus-agent-XXXXXX.tar.gz)"
trap 'rm -f "$TMP_ARCHIVE"' EXIT

curl -fsSL "$RELEASE_URL" -o "$TMP_ARCHIVE"
ACTUAL_SHA256="$(sha256sum "$TMP_ARCHIVE" | awk '{print $1}')"
if [[ "${ACTUAL_SHA256,,}" != "${EXPECTED_SHA256,,}" ]]; then
  echo "Checksum verification failed! Expected $EXPECTED_SHA256, got $ACTUAL_SHA256" >&2
  exit 1
fi

# Create restricted dedicated system user
if ! id -u argus >/dev/null 2>&1; then
  useradd --system --no-create-home --shell /usr/sbin/nologin argus
fi

mkdir -p "$INSTALL_DIR" "$CONFIG_DIR" "$DATA_DIR"
tar -xzf "$TMP_ARCHIVE" -C "$INSTALL_DIR"

chown -R argus:argus "$DATA_DIR" "$CONFIG_DIR"
chmod 0750 "$CONFIG_DIR" "$DATA_DIR"

# Enroll machine as restricted user
su -s /bin/sh argus -c "$INSTALL_DIR/argus-agent --enroll '$ENROLLMENT_CODE'"

# Install hardened systemd unit
install -m 0644 "$(dirname "$0")/argus-agent.service" /etc/systemd/system/argus-agent.service
systemctl daemon-reload
systemctl enable argus-agent.service
systemctl start argus-agent.service

sleep 2
if ! systemctl is-active --quiet argus-agent.service; then
  echo "Error: argus-agent.service failed to start." >&2
  journalctl -u argus-agent.service -n 20 --no-pager >&2 || true
  exit 1
fi

echo "Argus Sentinel Host Agent installed, enrolled, and running."
