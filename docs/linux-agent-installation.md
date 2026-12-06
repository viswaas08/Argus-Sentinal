# Linux Host Agent Installation

## Supported Platforms
- Ubuntu LTS and Debian stable.

## Installation
Download the installer from your configured release domain, inspect it, and run with `sudo`:
```bash
curl -fsSL https://YOUR-CONFIGURED-DOMAIN/install-argus.sh -o install-argus.sh
sudo bash install-argus.sh \
  --enrollment-code "SNT1...." \
  --release-url "https://YOUR-CONFIGURED-DOMAIN/releases/argus-agent-linux-amd64.tar.gz" \
  --sha256 "<published-sha256>"
```

## Least-Privilege & Sudoers
The agent runs as a dedicated `argus` system user (`NoNewPrivileges=true`, `ProtectSystem=strict`). For approved service restarts, configure a narrowly scoped `/etc/sudoers.d/argus-agent` rule allowing only `systemctl start|restart <registered-unit>`.
