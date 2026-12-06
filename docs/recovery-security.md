# Recovery & Audit Security

## Human-Gated Execution Flow
1. Detection/Prediction produces evidence; Recovery Agent proposes a structured plan.
2. Only `owner`, `admin`, or `manager` roles can approve (`staff` and machine agents cannot).
3. Approved command is written to `organizations/{orgId}/remote_commands/{commandId}` with immutable `action`, `target`, `orgId`, `agentId`, `approvedByUid`, and `expiresAt`.
4. The Host Agent validates:
   - Identity & org match
   - `status == 'approved'` and non-empty `approvedByUid`
   - `expiresAt > now`
   - Replay prevention via SQLite `executed_commands`
   - Strict action allowlist (`start/restart_windows_service`, `start/restart_systemd_service`, `run_health_check`) and registered service allowlist.
5. Verification Agent independently checks service, application, and database state.
6. Every approval, rejection, cancellation, and outcome is recorded in append-only `audit_logs`.
