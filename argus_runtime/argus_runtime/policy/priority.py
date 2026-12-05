from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, Optional

PriorityBand = Literal["P1", "P2", "P3", "P4", "P5"]
EscalationReason = Optional[
    Literal["confirmed_data_loss", "critical_security_incident", "complete_critical_outage"]
]


@dataclass
class PriorityResult:
    score: float
    band: PriorityBand
    reason: str
    escalated: bool


def calculate_priority(
    severity: float,
    business_impact: float,
    urgency: float,
    escalation_override: EscalationReason = None,
) -> PriorityResult:
    """Deterministic priority formula P = 0.40S + 0.35B + 0.25U with explicit P1 overrides."""
    s = max(1.0, min(5.0, float(severity)))
    b = max(1.0, min(5.0, float(business_impact)))
    u = max(1.0, min(5.0, float(urgency)))

    if escalation_override in {
        "confirmed_data_loss",
        "critical_security_incident",
        "complete_critical_outage",
    }:
        return PriorityResult(
            score=5.0,
            band="P1",
            reason=f"Escalated to P1 due to {escalation_override}",
            escalated=True,
        )

    score = round(0.40 * s + 0.35 * b + 0.25 * u, 2)
    if score >= 4.50:
        band: PriorityBand = "P1"
    elif score >= 3.50:
        band = "P2"
    elif score >= 2.50:
        band = "P3"
    elif score >= 1.50:
        band = "P4"
    else:
        band = "P5"

    return PriorityResult(
        score=score,
        band=band,
        reason=f"P = 0.40({s}) + 0.35({b}) + 0.25({u}) = {score:.2f}",
        escalated=False,
    )
