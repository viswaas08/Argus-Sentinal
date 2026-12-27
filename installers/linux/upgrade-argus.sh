#!/usr/bin/env bash
set -euo pipefail
NEW_BIN="${1:?Usage: upgrade-argus.sh <path-to-argus-agent>}"
BACKUP="/usr/local/bin/argus-agent.bak"
systemctl stop argus-agent || true
[ -f /usr/local/bin/argus-agent ] && cp /usr/local/bin/argus-agent "$BACKUP"
install -m 0755 "$NEW_BIN" /usr/local/bin/argus-agent
if /usr/local/bin/argus-agent --health >/dev/null 2>&1; then
  systemctl start argus-agent
  echo "Upgrade succeeded."
else
  echo "Health check failed; rolling back."
  [ -f "$BACKUP" ] && mv "$BACKUP" /usr/local/bin/argus-agent
  systemctl start argus-agent || true
  exit 1
fi
