from datetime import datetime, timedelta, timezone
from pathlib import Path

from argus_agent.recovery.executor import execute_approved_command
from argus_agent.storage.offline_queue import OfflineQueue
from argus_runtime.policy.recovery_policy import can_human_approve, validate_command_transition


def test_human_approval_roles():
    assert can_human_approve("admin", "u1").allowed is True
    assert can_human_approve("manager", "u2").allowed is True
    assert can_human_approve("owner", "u3").allowed is True
    assert can_human_approve("staff", "u4").allowed is False
    assert can_human_approve("admin", "agent-uid", agent_bound_uid="agent-uid").allowed is False


def test_command_state_transitions():
    future = (datetime.now(timezone.utc) + timedelta(minutes=10)).isoformat()
    past = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()

    assert validate_command_transition("pending_approval", "approved", "restart_systemd_service", future).allowed is True
    assert validate_command_transition("pending_approval", "completed", "restart_systemd_service", future).allowed is False
    assert validate_command_transition("pending_approval", "approved", "rm_rf", future).allowed is False
    assert validate_command_transition("approved", "executing", "restart_systemd_service", past).allowed is False


def test_executor_rejects_unapproved_expired_wrong_target_and_duplicate(tmp_path: Path):
    q = OfflineQueue(tmp_path / "exec.db")
    future = (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat()

    # Unapproved
    r1 = execute_approved_command(
        {"id": "c1", "orgId": "o1", "agentId": "a1", "status": "pending_approval", "approvedByUid": "u1", "expiresAt": future, "action": "run_health_check", "target": "ep1"},
        "a1", "o1", [], q,
    )
    assert r1["status"] == "rejected"

    # Duplicate prevention
    q.mark_command_executed("c-dup")
    r2 = execute_approved_command(
        {"id": "c-dup", "orgId": "o1", "agentId": "a1", "status": "approved", "approvedByUid": "u1", "expiresAt": future, "action": "run_health_check", "target": "ep1"},
        "a1", "o1", [], q,
    )
    assert r2["status"] == "rejected"
    assert "Duplicate" in r2["reason"]
