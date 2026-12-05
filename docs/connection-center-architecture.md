# Argus Sentinel Connection Center — Phase 1 Architecture & Audit

## 1. Existing Repository Audit

### Structure & Entry Points
- `frontend/`: React 19 + Vite 6 + TypeScript + Tailwind CSS web dashboard deployed at `https://argus-sentinal.web.app`.
  - Auth: `frontend/src/contexts/AuthContext.tsx` (Email/Password + Google OAuth).
  - Multi-tenancy: `frontend/src/contexts/TenantContext.tsx` + `frontend/src/lib/permissions.ts`.
  - Pages: `OverviewPage`, `MonitoringPage`, `AiOperationsPage`, `IncidentsPage`, `AgentsPage`, `RecoveryCenterPage`, `FinOpsPage`, `TeamPage`, `DeveloperAdminPage`.
- `firebase/`: `firestore.rules` & `firestore.indexes.json` deployed to Firebase project `argus-sentinal` (`(default)` database).
- `host_agent/argus_agent/`: Python 3.12+ Host Agent (`core`, `authentication`, `collectors`, `communication`, `security`, `storage`, `windows`, `linux`, `recovery`).
- `argus_runtime/argus_runtime/`: Always-on Python AsyncIO Orchestrator & 4 AI workers (`prediction`, `detection`, `recovery`, `verification`), priority/recovery policy, Gemini investigator, FinOps analyzer.
- `installers/`: Windows PyInstaller spec, Inno Setup `.iss`, PowerShell scripts, Linux `.sh` & systemd unit.
- `tests/`: 27 Python tests (`pytest`) + 12 Frontend tests (`vitest`).

### Toolchain Audit (Local Environment)
- Node.js `v25.6.1`, npm `11.17.0`, Python `3.13.7` (`.venv`), Firebase CLI `15.27.0`, Git `2.52.0` are installed.
- `rustc` / `cargo` (Tauri 2 Rust compiler) and `iscc` (Inno Setup) are **not** installed on this local machine. Tauri `src-tauri/` will be fully implemented and validated structurally, with CI/build instructions documented for environments with Rust + WebView2/WebKitGTK.

## 2. Reusable Components & Preservation Strategy
- **Preserved unchanged:** `frontend/`, `argus_runtime/`, `firebase.json`, `host_agent/argus_agent` collectors, SQLite `OfflineQueue`, DPAPI/`0600` `CredentialStore`, `allowlist.py`, and `enrollment.py`.
- **Extended:**
  - `firebase/firestore.rules`: Add organization-scoped `integrations`, `integration_discoveries`, `integration_health`, and `integration_events` collections.
  - `host_agent/argus_agent/`: Add `connectors/` framework and `ipc/` server (Windows Named Pipe + Linux Unix Domain Socket) with strict allowlisted operations.
  - `connection-center/` + `src-tauri/`: New Tauri 2 + React + TypeScript desktop application acting as the setup wizard, service verifier, machine registrar, and Agentic Integration Center.
