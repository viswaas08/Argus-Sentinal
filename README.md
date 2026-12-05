# Argus Sentinel

Multi-tenant AI-powered infrastructure operations platform built on a Firebase Spark-compatible frontend/data layer with an always-on Python AI runtime and cross-platform Host Agents (Windows 10/11/Server, Ubuntu LTS, Debian stable).

## Architecture Overview

1. **Web Application (`frontend/`)**: React + Vite + TypeScript + Tailwind CSS + Firebase Auth + Cloud Firestore, deployed to Firebase Hosting.
2. **Firebase Layer (`firebase/`)**: Authentication, Cloud Firestore multi-tenant schema, Security Rules, and composite indexes (Spark-compatible, no mandatory Blaze/Functions/Run).
3. **Host Agent (`host_agent/`)**: Single reusable Python 3.12+ package (`argus_agent`) with Windows DPAPI / Linux restricted credential storage, SQLite offline buffering, and least-privilege service/systemd integration.
4. **Argus AI Runtime (`argus_runtime/`)**: Always-on Python AsyncIO orchestrator supervising four logical AI workers (**Prediction**, **Detection**, **Recovery**, **Verification**), deterministic policy engine, Gemini investigation service, and FinOps analyzer.
5. **Installers (`installers/`)**: Desktop Connection Center installers (NSIS `.exe` / `.msi` on Windows, `.deb`/`.rpm`/`.AppImage` on Linux) bundling the Host Agent, plus headless PowerShell (`install-argus.ps1`) and Linux (`install-argus.sh` + `argus-agent.service`) installers.

## Quick Start

See `docs/deployment.md` and `PROJECT_SENTINEL_MASTER_ARCHITECTURE.md` for full setup, security architecture, and phase-by-phase implementation details.
