# Argus Sentinel — Complete Project Documentation

- **Version:** `1.0.10` (`VERSION`)
- **Live Web Deployment:** https://argus-sentinal.web.app
- **GitHub Repository:** https://github.com/viswaas08/Argus-Sentinal

---

## 1. Executive Overview

**Argus Sentinel** is a multi-tenant infrastructure observability, incident correlation, AI-assisted prioritization, and human-approved recovery control plane.

### Core Architectural Principles
1. **Deterministic-First Safety:** Telemetry validation, threshold detection, incident fingerprinting, capability allowlisting, recovery previewing, human approval enforcement, and post-action verification are deterministic. AI is strictly advisory and never approves or executes recovery actions.
2. **Server-Side AI Secret Isolation:** AdaptationLabs AI credentials (`ADAPTION_API_KEY`) live only in server-side environment variables inside the Render Node.js/Express proxy (`render-ai-proxy/`) or Cloudflare Worker (`cloudflare-ai-worker/`), never in Vite frontend bundles, Firestore documents, or browser `localStorage`.
3. **Multi-Tenant Workspace & System Isolation:** Supports **Individual** owner workspaces (`personal_{uid}`) and **Organization** team workspaces (`org_{uid}_{timestamp}`), with Firestore security rules (`firebase/firestore.rules`) and per-system staff scoping (`assignedApplicationIds`).
4. **Cross-Platform On-System Execution:** Includes a Python Host Agent (`host_agent/argus_agent/`), an AsyncIO AI Runtime (`argus_runtime/argus_runtime/`), a Tauri Desktop Connection Center (`connection-center/` + `src-tauri/`), and native Windows/Linux installers (`installers/`).

---

## 2. System & Cloud Architecture

```mermaid
flowchart LR
  subgraph Sources["Monitored Sources & On-System Services"]
    Agent["Python Host Agent\n(host_agent/argus_agent)"]
    Runtime["AsyncIO AI Runtime\n(argus_runtime)"]
    Sims["4 Built-in Simulators\n(/sim/kernelwatch, windows-health, infrapulse, agent)"]
    CC["Desktop Connection Center\n(connection-center + src-tauri)"]
  end

  subgraph Firebase["Firebase Cloud Layer (argus-sentinal)"]
    Auth["Firebase Authentication\n(Email/Password + Google OAuth)"]
    FS["Cloud Firestore\n(organizations/{orgId}/*)"]
    Rules["Security Rules\n(firebase/firestore.rules)"]
    Hosting["Firebase Hosting\n(argus-sentinal.web.app)"]
  end

  subgraph AI["Server-Side AI Gateway"]
    Render["Render Express Proxy\n(render-ai-proxy/server.js)"]
    CF["Cloudflare Worker Proxy\n(cloudflare-ai-worker/src/index.js)"]
    Adaption["AdaptationLabs AI API\n(gemma-4-26b-a4b-it)"]
  end

  Agent -->|"Telemetry, Heartbeats & Allowlisted Recovery"| FS
  Sims -->|"simulatorSync & simulatorCommands"| FS
  CC -->|"Host Enrollment"| Auth
  CC -->|"Service Lifecycle"| Agent
  Hosting -->|"React 19 + Vite + TS"| FS
  Hosting -->|"HTTPS /api/ai/analyze"| Render
  Hosting -->|"HTTPS /api/ai/analyze"| CF
  Render --> Adaption
  CF --> Adaption
  Runtime -->|"Prediction, Detection, Recovery & Verification"| FS
  Rules -.->|"Enforces tenant & role boundaries"| FS
```

---

## 3. Repository Structure

| Directory / File | Technology | Purpose |
|---|---|---|
| `frontend/` | React 19, Vite 6, TypeScript, Tailwind CSS v4, Firebase SDK v11 | Web control plane deployed to Firebase Hosting (`frontend/dist`). |
| `firebase/` | Firestore Security Rules & Indexes | `firestore.rules`, `firestore.indexes.json`, `firebase.json` enforcing tenant isolation and append-only `audit_logs`. |
| `render-ai-proxy/` | Node.js, Express 4, CORS | Server-side AdaptationLabs AI proxy (`server.js`, `package.json`) for Render deployment. |
| `cloudflare-ai-worker/` | Cloudflare Workers (`wrangler.toml`) | Edge AdaptationLabs AI proxy alternative (`src/index.js`). |
| `host_agent/` | Python (`argus_agent`) | On-system telemetry collector, DPAPI/Linux credential store, SQLite offline buffer, and allowlisted recovery executor. |
| `argus_runtime/` | Python AsyncIO | Managed local runtime supervising Prediction, Detection, Recovery, and Verification workers plus deterministic policy & FinOps modules. |
| `connection-center/` & `src-tauri/` | React 19, Vite, Tauri v2 (Rust) | Cross-platform desktop Connection Center (`com.argussentinel.connectioncenter`) for host enrollment and service diagnostics. |
| `installers/` | PowerShell, Bash, systemd, Inno Setup, PyInstaller | Native Windows (`install-argus.ps1`, `install-runtime.ps1`) and Linux (`install-argus.sh`, `install-runtime.sh`, `.service`) installers. |
| `tests/` | `pytest` | Python unit, integration, and security boundary test suites (102 tests). |

---

## 4. Web Application Routes (`frontend/src/App.tsx`)

| Route | Component | Purpose |
|---|---|---|
| `/` | `LandingPage` | Public landing page introducing Argus Sentinel capabilities and architecture. |
| `/login`, `/register` | `AuthPage` | Sign-in / registration with **Individual** vs **Organization** workspace selector and Google OAuth account picker. |
| `/app` | `OverviewPage` | Executive Light infrastructure overview: connected sources, active incidents (`Needs attention`), and recent audit events. |
| `/app/applications` | `ApplicationsPage` | Register and manage monitored applications, simulator connections, and host agent enrollment keys. |
| `/app/monitoring` | `MonitoringPage` | Real-time Source Status Table, Selected Source Detail with short-horizon forecast, HTTPS polling controls, and **Recent source incidents** log. |
| `/app/incidents` | `IncidentsPage` | Unified **Incidents & Recovery** workspace with device-wise grouping, per-device `P1` pinning, and embedded 7-stage recovery. |
| `/app/command-center`, `/app/recovery` | `IncidentsPage` | Compatibility routes opening the unified workspace directly on the **Recovery** tab. |
| `/app/team` | `TeamPage` | Organization member invitations, role assignment, and per-system staff access (`assignedApplicationIds`). |
| `/app/settings`, `/app/profile` | `ProfilePage` | User identity, password linking, 4 simulator console links, AdaptationLabs AI Proxy binding & usage diagnostics, workspace switching, and Danger Zone reset. |
| `/sim/kernelwatch` | `KernelWatchSimPage` | Linux virtual host simulator with `ScenarioLabPanel` (preview -> inject -> reset). |
| `/sim/windows-health` | `WindowsHealthSimPage` | Windows health and dependency simulator. |
| `/sim/infrapulse` | `InfraPulseSimPage` | Multi-node fleet simulator. |
| `/sim/agent` | `AgentServiceSimPage` | Edge telemetry agent service simulator. |
| `/developer-admin` | `DeveloperAdminPage` | Platform administrator console gated to provisioned `isPlatformAdmin` accounts. |

---

## 5. Authentication, Multi-Tenancy & RBAC

### 5.1 Sign-In & Workspace Routing
- **File:** `frontend/src/pages/AuthPage.tsx`, `frontend/src/contexts/AuthContext.tsx`, `frontend/src/contexts/TenantContext.tsx`, `frontend/src/lib/firebase.ts`
- `initializeAuth` uses `indexedDBLocalPersistence`, `browserLocalPersistence`, and `browserPopupRedirectResolver` so Google OAuth popups resolve cleanly without `auth/argument-error`.
- `signInWithGoogle` sets `prompt: 'select_account'` so signing out and re-authenticating lets users switch Google accounts cleanly.
- On `/login` and `/register`, users choose **Individual** or **Organization**:
  - **Individual:** Routes to `personal_{uid}` (`role: 'owner'`).
  - **Organization:** Routes to the user's Organization workspace (prioritizing `owner`/`admin` membership, or auto-provisioning a new Organization workspace if none exists yet).

### 5.2 Roles & Per-System Staff Assignment
- **File:** `frontend/src/types/tenant.ts`, `frontend/src/lib/permissions.ts`, `frontend/src/pages/TeamPage.tsx`
- Supported roles: `owner`, `admin`, `manager`, `operator`, `staff`, `viewer`.
- Organization owners/admins can assign both a role and specific systems (`assignedApplicationIds`) when inviting members or inline in the **Organization Members** table (audited as `member.systems_updated`).
- `filterByAssignedSystems()` in `frontend/src/lib/permissions.ts` scopes `applications` and `incidents` in `OverviewPage.tsx`, `MonitoringPage.tsx`, and `IncidentsPage.tsx` so non-admin staff see and manage only their assigned systems.

---

## 6. Monitoring, Simulation & Incident Correlation

### 6.1 Live Monitoring & Dynamic Simulators
- **Files:** `frontend/src/pages/MonitoringPage.tsx`, `frontend/src/services/simulators/firestoreBridge.ts`, `frontend/src/services/simulators/simRuntime.ts`, `frontend/src/services/monitoring/scheduler.ts`, `frontend/src/components/ScenarioLabPanel.tsx`
- Two telemetry transports are supported:
  1. **Firestore Bridge (`firestore_db`):** Real-time `onSnapshot` listeners on `organizations/{orgId}/simulatorSync/{appId}`.
  2. **HTTPS Browser-Session Polling:** Leader-tab coordinated polling (`browserMonitoringScheduler`) for HTTPS endpoints.
- `computeDynamicSimulatorState()` keeps healthy ticks strictly within nominal thresholds (CPU 20–44%, Memory 35–58%, Latency 14–38 ms) unless a manual fault scenario is active.
- `MonitoringPage.tsx` filters **Recent source incidents** to log only degraded/unhealthy states or active fault scenarios, keeping routine healthy heartbeats out of the incident log.

### 6.2 Fingerprint-Based Correlation
- **File:** `frontend/src/services/intelligence/incidentRecorder.ts`
- `buildIncidentFingerprint(orgId, applicationId, anomalyType)` generates a deterministic fingerprint (`{orgId}::{applicationId}::{anomalyType}`).
- `recordOrUpdateSimulatorIncident()` queries up to 50 matching incident documents; if an active (non-resolved) incident exists for that fingerprint, it updates `lastSeenAt`, `evidence`, and `telemetrySnapshot` without creating duplicate incidents or overwriting operator lifecycle status (`investigating`, `assigned_to_engineer`).

---

## 7. Unified Incidents & 7-Stage Recovery Workspace

- **Files:** `frontend/src/pages/IncidentsPage.tsx`, `frontend/src/components/recovery/IntegratedRecoveryWorkflow.tsx`, `frontend/src/services/recovery/recoveryClient.ts`, `frontend/src/services/intelligence/priorityEngine.ts`
- **Device-Scoped P1 Pinning:** Incidents are grouped by real device identity (`{applicationId}:{target}`). Within each device group, open `P1` Critical incidents are pinned at the top, followed by `P2`–`P5` (sorted by priority score and recency), with resolved incidents below.
- **Incident-Local Actions:** Each row exposes `View details` (Overview tab) and `Open recovery` (Recovery tab, enabled only when the incident is open, the target is online/enabled, and the user has permission). Selected `incidentId` and `tab` persist in URL search params.
- **7-Stage Recovery Pipeline (`IntegratedRecoveryWorkflow.tsx`):**
  1. **Validate target:** Confirms incident ID, registered workspace application match, and non-resolved lifecycle state.
  2. **Discover capabilities:** Calls `discoverRecoveryCapabilities()` (HTTPS) or loads allowlisted simulator capabilities.
  3. **Select action:** Chooses an allowlisted action and target component/scope.
  4. **Non-mutating preview:** Calls `requestRecoveryPreview()` or creates a bound simulator preview (auto-invalidated if action or target changes).
  5. **Human approval:** Requires explicit approval gated by `canApproveRecovery`, writing `recovery.approved` to `audit_logs`.
  6. **Idempotent execution:** Submits with a UUID `idempotencyKey` and duplicate-submission guard, writing to `recoveryExecutions`.
  7. **Independent verification:** Calls `verifyRecoveryIndependently()` or `verifyFirestoreRecoverySnapshot()`, writing to `verificationResults`; the incident is resolved via `resolveIncidentAndRestoreSimulator()` **only** after verification passes.

---

## 8. AdaptationLabs AI Integration & Optimization

### 8.1 Server-Side AI Proxies
- **Render Proxy (`render-ai-proxy/server.js`, `render-ai-proxy/package.json`):**
  - Root Directory: `render-ai-proxy` | Build: `npm install` | Start: `npm start` (`node server.js`) | Health Check: `/health`
  - Env vars: `ADAPTION_API_KEY`, `ADAPTION_MODEL` (default `gemma-4-26b-a4b-it`), `ADAPTION_BASE_URL` (default `https://api.prod.adaptionlabs.ai/api/v1`), `ALLOWED_ORIGINS`.
  - Endpoints: `GET /health` and `POST /api/ai/analyze`.
- **Cloudflare Worker (`cloudflare-ai-worker/src/index.js`, `wrangler.toml`):** Edge alternative exposing the same `/health` and `/api/ai/analyze` contract.

### 8.2 Client Deduplication, Caching & Attribution
- **Files:** `frontend/src/services/ai/workerAiClient.ts`, `frontend/src/components/ui/AiAttributionTag.tsx`, `frontend/src/pages/ProfilePage.tsx`
- `buildEvidenceFingerprint()` buckets CPU/Memory (`<75`, `75–89`, `>=90`) and Latency (`<250`, `250–799`, `>=800`) so minor telemetry jitter does not trigger redundant LLM calls.
- `inFlightAiRequests` and `aiResultCache` deduplicate concurrent calls and cache responses for a 60-second cooldown (logging skipped calls as `suppressed`), enforced with a 12-second `AbortController` timeout and deterministic fallback.
- `AiAttributionTag.tsx` displays exact provenance (`AI Analyzed`, `AI Prioritized`, `AI Recommendation`, `Deterministic`, `AI Pending`, `AI Unavailable`, `AI Stale`).
- `ProfilePage.tsx` (`/app/settings`) includes live AI usage metrics (`getAiUsageSummary()`), a paginated AI usage log, and a role-gated **Danger Zone** reset (`clearAllWorkspaceLogsAndReset`) requiring typed workspace-name confirmation.

---

## 9. On-System Host Agent, AI Runtime & Installers

### 9.1 Python Host Agent (`host_agent/argus_agent/`)
- **Entrypoint:** `host_agent/argus_agent/cli.py` (`--version`, `--health`, `--enroll-stdin`, `--enroll`, `--service-run`).
- **Modules:**
  - `collectors/`: System, application, and database telemetry collectors.
  - `security/`: Credential storage (`credentials.py` using Windows DPAPI / Linux restricted permissions) and recovery action `allowlist.py`.
  - `storage/`: SQLite offline queue (`offline_queue.py`) for resilient buffering.
  - `communication/` & `connectors/`: Firestore client, Docker connector, local HTTP, and REST connectors.
  - `recovery/`: Allowlisted `executor.py` for host-level service actions.
  - `windows/` & `linux/`: OS service adapters (`win_service_host.py`, `win_services.py`, `linux_services.py`).

### 9.2 Python AsyncIO Runtime (`argus_runtime/argus_runtime/`)
- **Entrypoints:** `service_runner.py`, `orchestrator.py`, `api_gateway.py`.
- **Modules:** `agents/` (Prediction, Detection, Recovery, Verification), `ai/` (`adaption_provider.py`, `http_server.py`, `pipeline.py`, `service.py`), `gemini/investigator.py`, `policy/` (`priority.py`, `recovery_policy.py`), `finops/analyzer.py`, `auth/machine_enrollment.py`.

### 9.3 Installation Commands
- **Windows (`installers/windows/install-argus.ps1`):**
  ```powershell
  .\installers\windows\install-argus.ps1 -EnrollmentCode "<ENROLLMENT_CODE>"
  .\installers\windows\install-runtime.ps1
  ```
- **Linux (`installers/linux/install-argus.sh`):**
  ```bash
  sudo bash ./installers/linux/install-argus.sh \
    --enrollment-code "<ENROLLMENT_CODE>" \
    --org-id "<ORG_ID>" \
    --project-id "<FIREBASE_PROJECT_ID>"
  sudo bash ./installers/linux/install-runtime.sh
  ```

---

## 10. Firestore Security Model (`firebase/firestore.rules`)

- Tenant-scoped collections live under `/organizations/{orgId}/`: `members`, `invitations`, `applications`, `simulatorSync`, `telemetry`, `incidents`, `recoveryExecutions`, `simulatorCommands`, `verificationResults`, `ai_analyses`, `agents`, `metrics`, `audit_logs`.
- Key rule helpers: `isMember(orgId)`, `isOrgAdminOrOwner(orgId)`, `canApproveRecovery(orgId)`, `isBoundAgent(orgId, agentId)`, `isPlatformAdmin()`.
- `audit_logs` is strictly append-only (`allow update, delete: if false;`), and `recoveryExecutions` rules reject any payload containing `approvalGrant`, `bearerToken`, or `apiKey`.

---

## 11. Local Development, Testing & Deployment

```bash
# Frontend tests & production build
cd frontend
npm ci
npm test          # Vitest: 11 test files, 41 tests
npm run build     # TypeScript check + Vite bundle

# Python tests (agent, runtime, security boundaries)
cd ..
python -m pytest -q   # 102 tests

# Deploy Firestore rules & Hosting
firebase deploy --only firestore:rules,hosting --project argus-sentinal
```
