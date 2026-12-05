from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Dict


class RecoveryAgent:
    """Produces structured, allowlist-constrained remediation plans requiring human approval."""

    def propose_plan(self, incident: Dict[str, Any], host_os: str) -> Dict[str, Any]:
        anomaly_type = str(incident.get("anomalyType", ""))
        target = str(incident.get("target", ""))
        org_id = str(incident.get("orgId", ""))
        host_id = str(incident.get("hostId", ""))

        is_windows = host_os.lower().startswith("win")
        if anomaly_type == "service_failure":
            action = "restart_windows_service" if is_windows else "restart_systemd_service"
            risk = "low"
            verification_steps = [
                f"Confirm service '{target}' reaches running/active state",
                "Verify no immediate crash within 10s",
            ]
        elif anomaly_type == "application_downtime":
            action = "run_health_check"
            risk = "low"
            verification_steps = [f"Confirm HTTP endpoint '{target}' returns expected status code"]
        else:
            action = "run_health_check"
            risk = "medium"
            verification_steps = ["Verify host CPU/memory and service health stabilize"]

        return {
            "orgId": org_id,
            "incidentId": incident.get("id", incident.get("incidentKey", "")),
            "agentId": host_id,
            "action": action,
            "target": target,
            "reason": f"Automated remediation proposal for {anomaly_type} on {target}",
            "risk": risk,
            "verificationSteps": verification_steps,
            "requiresHumanApproval": True,
            "status": "pending_approval",
            "expiresAt": (datetime.now(timezone.utc) + timedelta(minutes=30)).isoformat(),
            "createdAt": datetime.now(timezone.utc).isoformat(),
        }
