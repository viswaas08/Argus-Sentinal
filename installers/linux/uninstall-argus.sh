#!/usr/bin/env bash
set -euo pipefail
systemctl stop argus-agent || true
systemctl disable argus-agent || true
rm -f /etc/systemd/system/argus-agent.service
systemctl daemon-reload
rm -f /usr/local/bin/argus-agent
echo "Argus Sentinel Linux agent uninstalled. Data directory /var/lib/argus-sentinel preserved unless manually removed."
