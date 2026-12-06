#!/usr/bin/env bash
set -euo pipefail

RUNTIME_DIR="/opt/argus-sentinel/runtime"
DATA_DIR="/var/lib/argus-sentinel/runtime"
LOG_DIR="/var/log/argus-sentinel/runtime"
ENV_FILE="/etc/argus-sentinel/runtime.env"

if ! id -u argus-runtime >/dev/null 2>&1; then
  useradd --system --no-create-home --shell /usr/sbin/nologin argus-runtime
fi

mkdir -p "$RUNTIME_DIR" "$DATA_DIR"/{config,logs,state,queue,models} "$LOG_DIR" /etc/argus-sentinel
chown -R argus-runtime:argus-runtime "$DATA_DIR" "$LOG_DIR"
chmod 750 "$DATA_DIR" "$LOG_DIR"

if [[ ! -f "$ENV_FILE" ]]; then
  cat > "$ENV_FILE" <<'EOF'
# Populate your AdaptationLabs API key and GOOGLE_APPLICATION_CREDENTIALS outside git
ARGUS_CORS_ORIGIN=https://argus-sentinal.web.app
EOF
  chown root:argus-runtime "$ENV_FILE"
  chmod 640 "$ENV_FILE"
fi

if [[ "${1:-}" == "--enroll-stdin" ]]; then
  "$RUNTIME_DIR/.venv/bin/python" -m argus_runtime.service_runner --enroll-stdin
fi

install -m 644 "$(dirname "$0")/argus-runtime.service" /etc/systemd/system/argus-runtime.service
systemctl daemon-reload
systemctl enable argus-runtime.service
systemctl restart argus-runtime.service
systemctl status argus-runtime.service --no-pager
