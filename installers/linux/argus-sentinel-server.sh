#!/usr/bin/env bash
set -euo pipefail
# Headless Linux Host Service installer (no GUI/WebKit/display-server dependencies)

exec "$(dirname "$0")/install-argus.sh" "$@"
