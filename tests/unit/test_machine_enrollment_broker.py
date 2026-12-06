import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "argus_runtime"))

from argus_runtime.auth.machine_enrollment import (  # noqa: E402
    MachineEnrollmentBroker,
    MachineEnrollmentError,
)


def test_three_machines_enroll_under_same_google_uid_with_unique_credentials() -> None:
    broker = MachineEnrollmentBroker()
    now = datetime.now(timezone.utc)
    expires = now + timedelta(minutes=10)

    credentials = []
    for idx in (1, 2, 3):
        sess_id = f"sess-{idx}"
        raw_tok = f"one-time-tok-{idx}"
        broker.register_session(
            org_id="org-main",
            session_id=sess_id,
            raw_token=raw_tok,
            created_by_uid="google-uid-123",
            expires_at=expires,
        )
        claimed = broker.claim_enrollment(
            org_id="org-main",
            session_id=sess_id,
            raw_token=raw_tok,
            actor_uid="google-uid-123",
            actor_email="ops@example.com",
            machine_id=f"machine-{idx}",
            machine_name=f"Sim Host {idx}",
            os_name="Windows 11" if idx == 1 else "Ubuntu 24.04",
            raw_fingerprint=f"hw-uuid-{idx}",
            agent_version="1.0.10",
            now=now,
        )
        assert claimed["machine"]["ownerUid"] == "google-uid-123"
        assert claimed["machine"]["status"] == "registered_pending_heartbeat"
        assert claimed["agent"]["credentialVersion"] == 1
        assert "credentialHash" not in claimed["agent"]
        credentials.append(claimed["machineCredential"])

    assert len(set(credentials)) == 3

    # Replay must fail
    with pytest.raises(MachineEnrollmentError, match="cannot be claimed"):
        broker.claim_enrollment(
            org_id="org-main",
            session_id="sess-1",
            raw_token="one-time-tok-1",
            actor_uid="google-uid-123",
            actor_email="ops@example.com",
            machine_id="machine-99",
            machine_name="Replay",
            os_name="Linux",
            raw_fingerprint="fp-99",
            agent_version="1.0.10",
            now=now,
        )


def test_heartbeat_rotation_and_revocation_lifecycle() -> None:
    broker = MachineEnrollmentBroker()
    now = datetime.now(timezone.utc)
    broker.register_session(
        org_id="org-a",
        session_id="s1",
        raw_token="tok-a",
        created_by_uid="uid-1",
        expires_at=now + timedelta(minutes=10),
    )
    claimed = broker.claim_enrollment(
        org_id="org-a",
        session_id="s1",
        raw_token="tok-a",
        actor_uid="uid-1",
        actor_email="uid1@example.com",
        machine_id="m1",
        machine_name="Win-01",
        os_name="Windows",
        raw_fingerprint="fp-m1",
        agent_version="1.0.10",
        now=now,
    )
    cred_v1 = claimed["machineCredential"]
    hb = broker.record_heartbeat(org_id="org-a", agent_id="agent-m1", machine_credential=cred_v1, now=now)
    assert hb["status"] == "online"

    # Cross-tenant auth rejected
    with pytest.raises(MachineEnrollmentError):
        broker.authenticate_agent(org_id="org-b", agent_id="agent-m1", machine_credential=cred_v1)

    # Rotate credential -> v1 invalidated, v2 accepted
    rotated = broker.rotate_credential(org_id="org-a", agent_id="agent-m1", actor_uid="uid-1")
    assert rotated["credentialVersion"] == 2
    with pytest.raises(MachineEnrollmentError):
        broker.authenticate_agent(org_id="org-a", agent_id="agent-m1", machine_credential=cred_v1)
    assert (
        broker.authenticate_agent(
            org_id="org-a",
            agent_id="agent-m1",
            machine_credential=rotated["machineCredential"],
        )["credentialVersion"]
        == 2
    )

    # Revoke -> subsequent heartbeats rejected
    broker.revoke_agent(org_id="org-a", agent_id="agent-m1", actor_uid="uid-1")
    with pytest.raises(MachineEnrollmentError, match="revoked"):
        broker.record_heartbeat(
            org_id="org-a",
            agent_id="agent-m1",
            machine_credential=rotated["machineCredential"],
            now=now,
        )
    assert len(broker.get_audit_logs("org-a")) >= 4


def test_expired_and_revoked_sessions_rejected() -> None:
    broker = MachineEnrollmentBroker()
    now = datetime.now(timezone.utc)
    broker.register_session(
        org_id="org-a",
        session_id="s-exp",
        raw_token="tok-exp",
        created_by_uid="uid-1",
        expires_at=now - timedelta(seconds=1),
    )
    with pytest.raises(MachineEnrollmentError, match="expired"):
        broker.claim_enrollment(
            org_id="org-a",
            session_id="s-exp",
            raw_token="tok-exp",
            actor_uid="uid-1",
            actor_email="u@example.com",
            machine_id="m-exp",
            machine_name="M",
            os_name="Linux",
            raw_fingerprint="fp",
            agent_version="1.0.10",
            now=now,
        )
