#!/usr/bin/env bash
set -euo pipefail

systemctl stop argus-runtime.service || true
systemctl disable argus-runtime.service || true
rm -f /etc/systemd/system/argus-runtime.service
systemctl daemon-reload
echo "argus-runtime.service removed; data preserved under /var/lib/argus-sentinel/runtime"
