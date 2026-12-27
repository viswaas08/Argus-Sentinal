#!/usr/bin/env bash
set -euo pipefail
NEW_BIN="${1:?Usage: upgrade-argus.sh <path-to-argus-agent>}"
TARGET="/opt/argus-agent/argus-agent"
BACKUP="/opt/argus-agent/argus-agent.bak"
systemctl stop argus-agent.service || true
[ -f "$TARGET" ] && cp "$TARGET" "$BACKUP"
install -m 0755 "$NEW_BIN" "$TARGET"
if "$TARGET" --health >/dev/null 2>&1; then
  systemctl start argus-agent.service
  echo "Upgrade succeeded."
else
  echo "Health check failed; rolling back."
  [ -f "$BACKUP" ] && mv "$BACKUP" "$TARGET"
  systemctl start argus-agent.service || true
  exit 1
fi
