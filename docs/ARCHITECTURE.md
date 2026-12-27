# Argus Sentinel 2.0 Architecture

Argus Sentinel 2.0 is a local-first, distributed infrastructure monitoring and human-approved recovery control plane.

## 1. Core Components

| Component | Path | Responsibility |
|---|---|---|
| Rust Host Agent | `agent/` | Native Windows Service / Linux systemd daemon: 15s hardware/process/service/app sampling, SQLite bounded storage (`storage.rs`), deterministic local intelligence (`intelligence.rs`), hybrid sync (`sync.rs`), named-pipe IPC (`pipe.rs`), and idempotent service restart execution (`executor.rs`). |
| Elevated UAC Helper | `helper/` | Windows UAC binary (`argus-helper`) that grants/revokes per-service rights and validates service dependencies. |
| Shared Protocol | `shared/` | Named-pipe framing (`\\.\pipe\argus-sentinel-agent`, 4-byte big-endian UTF-8 JSON, 64 KB max) and critical Windows service denylist. |
| Cloud Backend API | `backend/` | Continuous Node.js/Express + Firebase Admin `/api/v1` API: enrollment claiming, heartbeat & offline checks, inventory, 2h telemetry summaries, immediate incident ingestion, diagnostic bundles, 30s post-restart verification, Email/Telegram alert retries, and advisory AI explanations. |
| Web Dashboard | `frontend/` | React 19 + TypeScript + Vite 6 + Tailwind v4 Nextcent-themed fleet console (`Overview`, `Fleet`, `Machine Detail`, `Applications`, `Monitoring`, `Incidents & Recovery`, `Diagnostics`, `Team`, `Settings`). |
| Connection Center | `connection-center/` & `src-tauri/` | Optional Tauri desktop bootstrapper for local service verification, enrollment, and diagnostics. |

## 2. Hybrid Synchronization Policy

- **Immediate:** Critical incidents, command acknowledgements, execution results, and 30s verification outcomes.
- **Every 2 minutes:** Lightweight heartbeat + command queue check (3 missed heartbeats -> `offline`).
- **Every 2 hours (configurable):** Aggregated telemetry summaries (`telemetrySummaries`).
- **On-demand / Incident-triggered:** Diagnostic bundles (`diagnosticReports`).
