#!/usr/bin/env bash
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Error: run with sudo or as root." >&2
  exit 1
fi

systemctl stop argus-agent.service || true
systemctl disable argus-agent.service || true
rm -f /etc/systemd/system/argus-agent.service
systemctl daemon-reload

rm -rf /opt/argus-agent /var/lib/argus-agent /etc/argus-agent
echo "Argus Sentinel Host Agent uninstalled."
