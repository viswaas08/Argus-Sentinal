# Troubleshooting Guide

- **Agent shows Offline in Dashboard:** Status is derived from `lastHeartbeat` freshness (`<= 90s` online, `<= 300s` degraded, `> 300s` offline). Check host network connectivity and `ArgusHostAgent` / `argus-agent.service` logs.
- **Enrollment Failed (Expired / Invalid):** Enrollment codes expire in 10 minutes and are single-use. Generate a fresh code from **Organization -> Agents -> Add Agent**.
- **Recovery Action Rejected:** Ensure the service name is in `allowed_services`, the command has not expired, and an `owner`, `admin`, or `manager` approved it.
- **Developer Console Access Denied:** Confirm your UID has `platformAdmin: true` custom claim or an active `platform_admins/{uid}` document.
