from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, Literal

VerificationOutcome = Literal[
    "recovered", "partially_recovered", "recovery_failed", "verification_timeout"
]


class VerificationAgent:
    """Independently verifies post-recovery host, service, application, and database state."""

    def verify(
        self,
        target: str,
        before_telemetry: Dict[str, Any],
        after_telemetry: Dict[str, Any] | None,
        timed_out: bool = False,
    ) -> Dict[str, Any]:
        now_iso = datetime.now(timezone.utc).isoformat()
        if timed_out or after_telemetry is None:
            return {
                "target": target,
                "outcome": "verification_timeout",
                "before": before_telemetry,
                "after": after_telemetry,
                "verifiedAt": now_iso,
            }

        svc_ok = True
        for svc in after_telemetry.get("services", []):
            if svc.get("name") == target:
                svc_ok = str(svc.get("state", "")).lower() in {"running", "active"}

        app_ok = True
        for app in after_telemetry.get("applications", []):
            if app.get("name") == target or app.get("id") == target:
                app_ok = bool(app.get("available", False))

        db_ok = all(d.get("available", True) for d in after_telemetry.get("databases", []))

        if svc_ok and app_ok and db_ok:
            outcome: VerificationOutcome = "recovered"
        elif svc_ok or app_ok:
            outcome = "partially_recovered"
        else:
            outcome = "recovery_failed"

        return {
            "target": target,
            "outcome": outcome,
            "serviceHealthy": svc_ok,
            "applicationHealthy": app_ok,
            "databaseHealthy": db_ok,
            "before": before_telemetry,
            "after": after_telemetry,
            "verifiedAt": now_iso,
        }
