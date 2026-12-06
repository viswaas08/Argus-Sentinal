from __future__ import annotations

from typing import Any, Dict, List, Optional

from argus_runtime.agents.detection import DetectionAgent
from argus_runtime.agents.recovery import RecoveryAgent
from argus_runtime.ai.service import ArgusAIService
from argus_runtime.policy.priority import calculate_priority


class IntelligentOpsPipeline:
    """
    Connects Detection -> Adaption AI Incident Analysis -> Recovery Plan & AI Recovery Analysis ->
    Interactive Prompting, while preserving deterministic priority and human approval gates.
    """

    def __init__(self, ai_service: Optional[ArgusAIService] = None) -> None:
        self.detector = DetectionAgent()
        self.recovery = RecoveryAgent()
        self.ai = ai_service or ArgusAIService()

    def process_telemetry(
        self,
        actor_uid: str,
        actor_org_id: str,
        org_id: str,
        host_id: str,
        host_os: str,
        telemetry: Dict[str, Any],
    ) -> List[Dict[str, Any]]:
        anomalies = self.detector.detect(org_id, host_id, telemetry)
        results: List[Dict[str, Any]] = []

        for inc in anomalies:
            # Deterministic priority (AI cannot override)
            sev_map = {"critical": 5.0, "high": 4.0, "medium": 3.0, "low": 2.0}
            s = sev_map.get(str(inc.get("severity", "medium")), 3.0)
            prio = calculate_priority(s, s, s)
            inc["priorityScore"] = prio.score
            inc["priorityBand"] = prio.band
            inc["priorityReason"] = prio.reason

            # AI Incident Analysis (falls back gracefully if AI disabled/unavailable)
            ai_analysis = None
            ai_cached = False
            ai_error = None
            try:
                out, ai_cached = self.ai.analyze_incident(
                    actor_uid=actor_uid,
                    actor_org_id=actor_org_id,
                    target_org_id=org_id,
                    incident=inc,
                    device_org_id=org_id,
                )
                ai_analysis = out.model_dump()
            except Exception as exc:
                ai_error = str(exc)

            # Deterministic Recovery Plan (requires human approval)
            plan = self.recovery.propose_plan(inc, host_os=host_os)

            # AI Recovery Analysis (advisory review of proposed allowlisted action)
            recovery_analysis = None
            try:
                rec_resp = self.ai.chat(
                    actor_uid=actor_uid,
                    actor_org_id=actor_org_id,
                    target_org_id=org_id,
                    prompt=(
                        f"Review the proposed allowlisted recovery action '{plan['action']}' "
                        f"on target '{plan['target']}' (risk={plan['risk']}). "
                        "Explain pre-checks and verification criteria."
                    ),
                    context={"incident": inc, "proposedPlan": plan},
                    device_org_id=org_id,
                )
                recovery_analysis = {
                    "advisory": rec_resp.content,
                    "model": rec_resp.model,
                    "advisoryOnly": True,
                }
            except Exception:
                recovery_analysis = None

            results.append(
                {
                    "incident": inc,
                    "aiAnalysis": ai_analysis,
                    "aiCached": ai_cached,
                    "aiError": ai_error,
                    "recoveryPlan": plan,
                    "recoveryAnalysis": recovery_analysis,
                }
            )

        return results
