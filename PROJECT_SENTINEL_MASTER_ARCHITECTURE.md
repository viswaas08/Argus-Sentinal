# Argus Sentinel — Master Architecture & Phase 1 Audit

## 1. Repository Inventory (Initial State)

- **Workspace:** `E:\2026\HACKATHON-2026\SNS TRIVORA 2026\ARGUS SENTINAL`
- **Initial Contents:** Empty greenfield repository (no existing source files, no existing Firebase config, no existing frontend or Python code).
- **Available Toolchain:**
  - Node.js `v25.6.1`, npm `11.17.0`
  - Python `3.13.7` (virtual environment `.venv` initialized)
  - Firebase CLI `15.27.0`
  - Git `2.52.0`

Because this is a greenfield repository, there are no conflicting legacy implementations or destructive migrations required. All 12 phases will be built cleanly to specification.

## 2. System Architecture Diagram

```text
                    React + Vite Dashboard (TypeScript + Tailwind)
                         Firebase Hosting / HTTPS
                                    |
                          Firebase Authentication
                                    |
                             Cloud Firestore
                                    |
             +----------------------+----------------------+
             |                                             |
       Host Agent Fleet                             Argus AI Runtime
   Windows / Windows Server                        Python Orchestrator
   Ubuntu / Debian Linux                                   |
             |                                 +-----------+-----------+
       Metrics / Heartbeats                    |           |           |
       Health / Events                     Prediction   Detection   Recovery
                                                  \         |          /
                                                   \        |         /
                                                       Verification
                                                            |
                                                 Investigation & Policy
                                                 Human Approval Gate
                                                            |
                                                  Approved Host Action
                                                            |
                                                 Host Agent Executor
                                                            |
                                                 Independent Verification
                                                            |
                                                      Audit History
```

## 3. Firebase Schema & Security-Rule Design

- **Multi-Tenant Isolation:** Every tenant-owned collection lives under `organizations/{orgId}/...` (including personal workspaces provisioned as `type: "individual"` organizations with a single `owner` member).
- **Platform Administration:** `platform_admins/{userId}`, `platform_settings/{settingId}`, `platform_releases/{releaseId}` are strictly restricted to explicitly provisioned platform developers.
- **Machine Identity Binding:** Host Agents authenticate via Firebase Auth (UID) and are bound to `organizations/{orgId}/agents/{agentId}` (`boundUid == request.auth.uid`, `status != 'revoked'`).
- **Spark Quota Discipline:** Configurable sampling, metric summaries (`metric_summaries`), bounded queries with pagination/limits, and SQLite offline buffering on agents.

## 4. Frontend Route & Component Plan

- `/` — Public landing & authentication (`/login`, `/register`)
- `/app` — Workspace-scoped dashboard:
  - Overview, Host Monitoring, AI Operations, Incident Command Center, Agent Management, Recovery Center, Cost Optimization (FinOps), Workspace Settings & Team Members.
- `/developer-admin` — Private platform-level Developer Admin Console (Overview, Users, Organizations, Host Agents, AI Workers, Incidents, Platform Health, Usage & Quotas, Releases, Security Audit, Platform Settings).

## 5. Python Backend & Host Agent Plan

- `host_agent/argus_agent`: `core`, `authentication`, `collectors`, `communication`, `security`, `storage`, `windows`, `linux`, `recovery`.
- `argus_runtime/argus_runtime`: `orchestrator`, `agents` (prediction, detection, recovery, verification), `policy`, `gemini`, `finops`, `communication`.
- No Docker or Kubernetes required; runs natively on Windows/Linux.

## 6. Gap Analysis & Phased Execution Plan

| Phase | Scope | Key Deliverables |
|---|---|---|
| 1 | Repository Audit & Scaffolding | Architecture doc, repo layout, `.venv`, `README.md` |
| 2 | Firebase Multi-Tenancy & Security | `firestore.rules`, `firestore.indexes.json`, `firebase.json`, Auth/Tenant React context & tests |
| 3 | Developer Admin Console | `/developer-admin` routes, real Firestore queries, audited admin actions |
| 4 | Windows Host Agent | `argus_agent` core, Windows collectors, DPAPI, SQLite queue, Windows Service |
| 5 | Linux Host Agent | Linux collectors, systemd monitoring/recovery, restricted file credentials |
| 6 | Installers (EXE, PS1, SH) | PyInstaller spec, Inno Setup script, `install-argus.ps1`, `install-argus.sh`, `argus-agent.service` |
| 7 | Agent Registration & Enrollment | Single-use hashed token generation, atomic claim, UID binding, heartbeat, revocation |
| 8 | Four AI Agents & Orchestrator | AsyncIO Orchestrator, Prediction, Detection, Recovery, Verification workers, leases & retries |
| 9 | Incident & AI Intelligence | Deduplication, `P = 0.40S + 0.35B + 0.25U` priority, Gemini investigation, Incident Command Center |
| 10 | Recovery & Verification | Human approval workflow, allowlist policy engine, execution locks, verification & audit logs |
| 11 | FinOps & Optimization | Utilization analyzer, recommendations, pricing config, approval workflow |
| 12 | Integration, Security & Release | E2E tests, tenant isolation tests, full `docs/*.md`, Firebase Hosting build |

## 7. Risks & Dependencies

- **Firebase Spark Limits:** Mitigated via configurable collection intervals, metric aggregation, and offline SQLite batching.
- **No Cloud Functions on Spark:** Mitigated by enforcing strict Security Rules (immutable fields, state transition guards, UID binding) and running trusted orchestration/verification in the always-on Python `argus_runtime`.
- **Credential Safety:** Never embed Firebase Admin JSON or Gemini API keys in frontend or Host Agent binaries.
