# Migration & Rollback Guide (1.0 -> 2.0)

## What Changed in 2.0
1. Removed all built-in simulators (`/sim/*`), demo sites, and legacy Python `host_agent/` modules.
2. Replaced `render-ai-proxy/` with `backend/` (`/api/v1`).
3. Replaced the Python agent with the native Rust `agent/` crate (`storage.rs`, `monitors.rs`, `intelligence.rs`, `sync.rs`, `executor.rs`, `pipe.rs`, `dpapi.rs`).
4. Added `/app/fleet`, `/app/fleet/:machineId`, and `/app/diagnostics` in `frontend/` using the Nextcent light theme.
5. Preserved existing `organizations`, `members`, `incidents`, and `audit_logs` Firestore collections.

## Rollback
- **Agent:** Run `installers/windows/upgrade-argus.ps1` or `installers/linux/upgrade-argus.sh`; both back up the previous binary and roll back automatically if `--health` fails.
- **Cloud:** Deploy the previous Git tag commit to Firebase Hosting and Render.
