from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Iterable, Set

ALLOWED_ACTIONS: Set[str] = {
    "restart_windows_service",
    "start_windows_service",
    "restart_systemd_service",
    "start_systemd_service",
    "run_health_check",
}

_SAFE_NAME_RE = re.compile(r"^[A-Za-z0-9_.\-@:]{1,128}$")


@dataclass
class CommandValidationResult:
    valid: bool
    reason: str = ""


def validate_remote_command(
    command: dict,
    expected_agent_id: str,
    expected_org_id: str,
    allowed_services: Iterable[str],
    already_executed: bool = False,
    now: datetime | None = None,
) -> CommandValidationResult:
    """Deterministic validation of remote recovery commands before execution."""
    if already_executed:
        return CommandValidationResult(False, "Duplicate command execution rejected")

    if command.get("orgId") != expected_org_id:
        return CommandValidationResult(False, "Organization mismatch")

    if command.get("agentId") != expected_agent_id:
        return CommandValidationResult(False, "Target agent mismatch")

    if command.get("status") != "approved":
        return CommandValidationResult(False, "Command is not approved")

    if not command.get("approvedByUid"):
        return CommandValidationResult(False, "Missing human approver UID")

    expires_at_raw = command.get("expiresAt")
    if not expires_at_raw:
        return CommandValidationResult(False, "Missing command expiration timestamp")

    current_time = now or datetime.now(timezone.utc)
    expires_at = datetime.fromisoformat(str(expires_at_raw).replace("Z", "+00:00"))
    if expires_at <= current_time:
        return CommandValidationResult(False, "Command has expired")

    action = str(command.get("action", ""))
    if action not in ALLOWED_ACTIONS:
        return CommandValidationResult(False, f"Action '{action}' is not in allowlist")

    target = str(command.get("target", ""))
    if not _SAFE_NAME_RE.match(target):
        return CommandValidationResult(False, "Target contains disallowed characters")

    if action != "run_health_check":
        allowed = set(allowed_services)
        if target not in allowed:
            return CommandValidationResult(
                False, f"Service '{target}' is not explicitly registered in agent allowlist"
            )

    return CommandValidationResult(True, "OK")
