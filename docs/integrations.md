# Argus Connector Framework & Integrations

## Modular Connector Interface
All connectors implement `argus_agent.connectors.base.Connector` (`discover`, `validate_configuration`, `test_connection`, `collect`, `get_capabilities`, `health_check`, `disconnect`).

## Supported Connectors
- **Windows / Linux**: OS metrics, services/systemd, processes.
- **Docker**: Named pipe (`//./pipe/docker_engine`) or Unix socket (`/var/run/docker.sock`); unauthenticated TCP `:2375` is rejected.
- **HTTP/HTTPS**, **Log Files** (with secret redaction), **Database** (read-only), **OpenTelemetry**, **Restricted Browser** (origin allowlist), **SNMP** (read-only OID allowlist).
