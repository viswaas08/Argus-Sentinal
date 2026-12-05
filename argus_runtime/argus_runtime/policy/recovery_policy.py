from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Dict, Set

APPROVER_ROLES: Set[str] = {"owner", "admin", "manager"}
ALLOWLISTED_ACTIONS: Set[str] = {
    "restart_windows_service",
    "start_windows_service",
    "restart_systemd_service",
    "start_systemd_service",
    "run_health_check",
}
VALID_TRANSITIONS: Dict[str, Set[str]] = {
    "pending_approval": {"approved", "rejected", "cancelled", "expired"},
    "approved": {"executing", "cancelled", "expired"},
    "executing": {"completed", "failed", "expired"},
    "completed": set(),
    "failed": set(),
    "rejected": set(),
    "expired": set(),
    "cancelled": set(),
}


@dataclass
class PolicyDecision:
    allowed: bool
    reason: str


def can_human_approve(role: str, actor_uid: str, agent_bound_uid: str | None = None) -> PolicyDecision:
    if agent_bound_uid and actor_uid == agent_bound_uid:
        return PolicyDecision(False, "Machine agent cannot approve its own recovery action")
    if role not in APPROVER_ROLES:
        return PolicyDecision(False, f"Role '{role}' is not authorized to approve recovery")
    return PolicyDecision(True, "Authorized")


def validate_command_transition(
    current_status: str,
    next_status: str,
    action: str,
    expires_at_iso: str,
    now: datetime | None = None,
) -> PolicyDecision:
    if action not in ALLOWLISTED_ACTIONS:
        return PolicyDecision(False, f"Action '{action}' is not in recovery allowlist")

    allowed_next = VALID_TRANSITIONS.get(current_status, set())
    if next_status not in allowed_next:
        return PolicyDecision(False, f"Invalid transition {current_status} -> {next_status}")

    current_time = now or datetime.now(timezone.utc)
    expires_at = datetime.fromisoformat(expires_at_iso.replace("Z", "+00:00"))
    if next_status in {"approved", "executing"} and expires_at <= current_time:
        return PolicyDecision(False, "Command has expired")

    return PolicyDecision(True, "Valid transition")
