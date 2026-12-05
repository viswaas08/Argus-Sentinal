# Secure Local IPC Architecture

## Transport & Access Control
- **Windows:** Named Pipe `\\.\pipe\argus-sentinel-agent` with restrictive ACLs.
- **Linux:** Unix Domain Socket `/run/argus-agent/argus.sock` with `0660` permissions owned by `argus:argus`.

## Authentication & Allowlist
- Every IPC request requires `auth_token` verified via constant-time `hmac.compare_digest`.
- Only explicitly allowlisted operations (`get_service_status`, `get_machine_information`, `get_registration_status`, `discover_applications`, `discover_docker`, `list_integrations`, `test_integration`, `configure_integration`, `disconnect_integration`, `get_agent_diagnostics`, `check_updates`, `request_safe_service_restart`) are accepted.
- Arbitrary shell, PowerShell, SSH, Docker CLI, or Python execution operations are strictly rejected.
