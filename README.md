# Argus Sentinel (v1.0.10)

**Live Deployment:** https://argus-sentinal.web.app  
**GitHub Repository:** https://github.com/viswaas08/Argus-Sentinal

Argus Sentinel is a multi-tenant infrastructure intelligence, observability, and human-approved recovery control plane. It combines a Firebase-hosted React + TypeScript web console (`frontend/`), Cloud Firestore security rules (`firebase/`), a continuous Node.js/Express backend (`backend/`), a Rust Windows host agent (`agent/`), an elevated UAC helper (`helper/`), a shared named-pipe protocol (`shared/`), and a Tauri desktop Connection Center (`connection-center/` + `src-tauri/`).

---

## System Architecture

```mermaid
flowchart LR
  Sim["4 Built-in Simulators (/sim/*) & Host Agent (host_agent/)"] -->|"Telemetry & Heartbeats"| FS["Cloud Firestore (organizations/{orgId}/*)"]
  FS -->|"Real-time onSnapshot"| UI["Argus Sentinel Web App (frontend/)"]
  UI -->|"Profile-Bound HTTPS Proxy"| AI["AdaptationLabs AI Proxy (cloudflare-ai-worker/ | render-ai-proxy/)"]
  UI -->|"7-Stage Preview -> Approval -> Execute"| Cmd["simulatorCommands / Endpoint API"]
  Cmd --> Sim
  Sim -->|"Post-Action State"| Verify["Deterministic Verification (verificationResults)"]
  Verify --> FS
  Runtime["Argus Python Runtime (argus_runtime/)"] -->|"Prediction / Detection / Recovery / Verification"| FS
```

### Repository Modules

| Directory | Purpose |
|---|---|
| `frontend/` | React 19 + Vite 6 + TypeScript + Tailwind CSS v4 web console deployed to Firebase Hosting (`argus-sentinal.web.app`). |
| `firebase/` | `firestore.rules`, `firestore.indexes.json`, and `firebase.json` enforcing tenant isolation, role permissions, and append-only `audit_logs`. |
| `cloudflare-ai-worker/` | Edge proxy (`src/index.js`, `wrangler.toml`) keeping AdaptationLabs API secrets server-side. |
| `backend/` | Continuous Node.js/Express + Firebase Admin `/api/v1` API, enrollment, offline check, alert dispatcher, and AI explain endpoint. |
| `agent/` | Rust Windows Service (`ArgusHostAgent`) with DPAPI token storage, SQLite queue, named-pipe server, and safe restart executor. |
| `helper/` | Elevated UAC Rust binary (`argus-helper`) that grants/revokes per-service rights and validates service dependencies. |
| `shared/` | Shared Rust protocol types, 4-byte big-endian named-pipe framing (64 KB max), and critical Windows service denylist. |
| `argus_runtime/` | Python AsyncIO orchestrator (`orchestrator.py`, `api_gateway.py`, `service_runner.py`, `ai/`, `policy/`, `finops/`). |
| `connection-center/` & `src-tauri/` | Desktop Connection Center app (React + Tauri/Rust) for enrolling hosts and managing agent connections. |
| `installers/` | Windows (`install-argus.ps1`, `install-runtime.ps1`) and Linux (`install-argus.sh`, `install-runtime.sh`, `argus-agent.service`) installers. |
| `tests/` | Python unit, integration, and security boundary tests (`pytest`). |

---

## Core Operational Workflows

1. **Workspace & Role-Scoped Access (`frontend/src/pages/AuthPage.tsx`, `TeamPage.tsx`, `TenantContext.tsx`, `permissions.ts`)**
   - Login and registration support choosing **Individual** (personal owner workspace) or **Organization** (team workspace).
   - Organization owners/admins invite members, assign roles (`owner`, `admin`, `manager`, `operator`, `staff`, `viewer`), and explicitly assign which registered systems (`assignedApplicationIds`) each non-admin staff member can view and manage (`filterByAssignedSystems`).
2. **Live Monitoring & Scenario Lab (`MonitoringPage.tsx`, `ScenarioLabPanel.tsx`, `simRuntime.ts`)**
   - Tracks real-time Firestore simulator sync and HTTPS browser-session polling (`browserMonitoringScheduler`).
   - Dynamic simulator ticks stay within healthy nominal thresholds; failures occur only from explicit manual fault injection in the simulators (`/sim/kernelwatch`, `/sim/windows-health`, `/sim/infrapulse`, `/sim/agent`).
   - **Recent source incidents** logs only degraded/unhealthy states or active fault scenarios.
3. **Unified Incidents & Recovery (`IncidentsPage.tsx`, `IntegratedRecoveryWorkflow.tsx`, `incidentRecorder.ts`)**
   - Groups incidents by real device/source identity (`applicationId`/`agentId` + `target`) and pins open `P1` incidents at the top **within each device group**.
   - Deduplicates recurring polls via `buildIncidentFingerprint` (`limit(50)` active check).
   - Embeds the full **7-stage recovery workflow** inside each incident's **Recovery** tab: `1. Validate target` → `2. Discover capabilities` → `3. Select action` → `4. Non-mutating preview` → `5. Human approval` → `6. Idempotent execution` → `7. Independent verification`.
4. **AdaptationLabs AI Utilisation & Attribution (`workerAiClient.ts`, `AiAttributionTag.tsx`, `ProfilePage.tsx`)**
   - Uses threshold-bucketed `buildEvidenceFingerprint`, in-flight deduplication, 60s cooldown caching, bounded context (`buildCompactTelemetryContext`), and 12s timeouts.
   - Displays accurate provenance tags (`AI Analyzed`, `AI Prioritized`, `AI Recommendation`, `Deterministic`, `AI Unavailable`) and usage diagnostics in Settings (`/app/settings`).
   - Role-gated **Danger Zone** reset (`clearAllWorkspaceLogsAndReset`) clears central telemetry, incidents, executions, commands, verifications, and AI logs while preserving immutable `audit_logs` and simulator states.

---

## On-System AI Agent & Runtime Installation

### Local Windows Build (NSIS Installer)

Prerequisites: Rust stable toolchain (`1.80+`, `x86_64-pc-windows-msvc`), Node.js `22+`, WebView2 Runtime, and NSIS (bundled by Tauri CLI).

```powershell
cargo build --release -p argus-agent -p argus-helper; Copy-Item target\release\argus-agent.exe, target\release\argus-helper.exe src-tauri\resources\ -Force; npx --yes @tauri-apps/cli@^2 build --bundles nsis
```

The per-machine NSIS installer is written to `target\release\bundle\nsis\`.

### Windows (PowerShell 5.1+ / 7+ as Administrator)
```powershell
# Install and verify ArgusHostAgent (installers/windows/install-argus.ps1)
.\installers\windows\install-argus.ps1 -EnrollmentCode "<ENROLLMENT_CODE>"

# Optional: Install local Argus AI Runtime service
.\installers\windows\install-runtime.ps1
```

### Linux (Ubuntu / Debian / RHEL / Fedora as root)
```bash
# Install argus-agent systemd service (installers/linux/install-argus.sh)
sudo bash ./installers/linux/install-argus.sh \
  --enrollment-code "<ENROLLMENT_CODE>" \
  --org-id "<ORG_ID>" \
  --project-id "<FIREBASE_PROJECT_ID>"

# Optional: Install local Argus AI Runtime systemd service
sudo bash ./installers/linux/install-runtime.sh
```

### Running from Source (Python 3.12+)
```bash
# Host Agent CLI (host_agent/argus_agent/cli.py)
python -m argus_agent.cli --help

# Argus AI Runtime (argus_runtime/argus_runtime/service_runner.py)
python -m argus_runtime.service_runner
```

---

## Local Development & Verification

```bash
# 1. Frontend unit tests & production build
cd frontend
npm ci
npm test
npm run build

# 2. Python agent, runtime, and security boundary tests
cd ..
python -m pytest -q
```

---

## Render Deployment (AdaptationLabs AI Proxy — `render-ai-proxy/`)

The Render service lives in `render-ai-proxy/` (`package.json` + `server.js`) and keeps the `ADAPTION_API_KEY` secret server-side:

- **Root Directory:** `render-ai-proxy`
- **Build Command:** `npm install`
- **Start Command:** `npm start` (`node server.js`)
- **Health Check Path:** `/health`
- **Environment Variables:**
  - `ADAPTION_API_KEY` (required — AdaptationLabs API key)
  - `ADAPTION_MODEL` (default: `gemma-4-26b-a4b-it`)
  - `ADAPTION_BASE_URL` (default: `https://api.prod.adaptionlabs.ai/api/v1`)
  - `ALLOWED_ORIGINS` (default: `https://argus-sentinal.web.app,http://localhost:5173`)

Once deployed on Render, paste your `https://<your-service>.onrender.com` URL into **Settings → AdaptationLabs AI Proxy** (`/app/settings`) and click **Save & Bind Worker**.

Verified test results on current codebase:
- **Frontend (`vitest run`)**: 11 test files passed, 41 tests passed.
- **TypeScript + Vite build (`tsc -b && vite build`)**: succeeded cleanly.
- **Python (`pytest -q`)**: 102 tests passed.
