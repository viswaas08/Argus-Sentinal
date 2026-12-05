from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, Iterable

from argus_agent.collectors.app_collector import check_http_endpoints
from argus_agent.core.config import HttpEndpointConfig
from argus_agent.security.allowlist import validate_remote_command
from argus_agent.storage.offline_queue import OfflineQueue
from argus_agent.windows.win_services import execute_windows_service_action


def execute_approved_command(
    command: Dict[str, Any],
    agent_id: str,
    org_id: str,
    allowed_services: Iterable[str],
    queue: OfflineQueue,
    http_endpoints: list[HttpEndpointConfig] | None = None,
) -> Dict[str, Any]:
    command_id = str(command.get("id", ""))
    already_done = queue.has_executed_command(command_id) if command_id else False

    validation = validate_remote_command(
        command=command,
        expected_agent_id=agent_id,
        expected_org_id=org_id,
        allowed_services=allowed_services,
        already_executed=already_done,
    )
    if not validation.valid:
        return {
            "commandId": command_id,
            "status": "rejected",
            "reason": validation.reason,
            "executedAt": datetime.now(timezone.utc).isoformat(),
        }

    action = str(command["action"])
    target = str(command["target"])

    if command_id and not queue.claim_command(command_id):
        return {
            "commandId": command_id,
            "status": "rejected",
            "reason": "Duplicate or active command lease rejected",
            "executedAt": datetime.now(timezone.utc).isoformat(),
        }

    if action in {"start_windows_service", "restart_windows_service"}:
        result = execute_windows_service_action(action, target)
    elif action in {"start_systemd_service", "restart_systemd_service"}:
        from argus_agent.linux.linux_services import execute_systemd_service_action

        result = execute_systemd_service_action(action, target)
    elif action == "run_health_check":
        eps = [e for e in (http_endpoints or []) if e.id == target or e.name == target]
        checks = check_http_endpoints(eps)
        result = {"ok": bool(checks) and all(c["available"] for c in checks), "checks": checks}
    else:
        result = {"ok": False, "error": f"Unhandled action {action}"}

    final_status = "completed" if result.get("ok") else "failed"
    if command_id:
        queue.record_command_outcome(command_id, final_status)

    return {
        "commandId": command_id,
        "status": final_status,
        "result": result,
        "executedAt": datetime.now(timezone.utc).isoformat(),
    }
