#!/usr/bin/env bash
set -euo pipefail
systemctl stop argus-agent.service || true
systemctl disable argus-agent.service || true
rm -f /etc/systemd/system/argus-agent.service
systemctl daemon-reload
rm -rf /opt/argus-agent /run/argus-agent
echo "Argus Sentinel Linux agent uninstalled. Config/data in /etc/argus-agent and /var/lib/argus-agent preserved unless manually removed."
