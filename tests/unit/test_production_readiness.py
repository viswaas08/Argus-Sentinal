from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

from argus_agent.authentication.enrollment_verifier import TrustedEnrollmentVerifier
from argus_agent.authentication.firebase_auth import FirebaseAuthClient
from argus_agent.communication.firestore_client import FirestoreApiError, FirestoreRestClient
from argus_agent.core.config import (
    AgentConfig,
    is_enrolled_config_valid,
    load_agent_config,
    save_agent_config,
)
from argus_agent.ipc.server import build_default_ipc_router
from argus_agent.storage.offline_queue import OfflineQueue
from scripts.validate_tauri_resources import validate_tauri_config

ROOT = Path(__file__).resolve().parents[2]


def test_tauri_icons_and_resources_valid():
    assert validate_tauri_config(ROOT, require_agent_binary=False) == []
    ico = (ROOT / "src-tauri" / "icons" / "icon.ico").read_bytes()
    assert ico[:4] == b"\x00\x00\x01\x00"  # Valid ICO magic header


def test_agent_config_persistence_and_validation(tmp_path: Path):
    cfg = AgentConfig(
        agent_id="ag-1",
        org_id="org-1",
        firebase_project_id="argus-sentinal",
        data_dir=tmp_path,
    )
    save_agent_config(cfg)
    loaded = load_agent_config(tmp_path)
    assert loaded.agent_id == "ag-1"
    assert loaded.firebase_project_id == "argus-sentinal"
    assert is_enrolled_config_valid(loaded, {"idToken": "tok"}) is True
    assert is_enrolled_config_valid(loaded, None) is False


def test_firestore_rest_heartbeat_uses_update_mask_and_classifies_errors():
    client = FirestoreRestClient("argus-sentinal", "tok", max_retries=0)
    mock_resp = MagicMock(ok=True)
    mock_resp.json.return_value = {"fields": {}}

    with patch.object(client.session, "request", return_value=mock_resp) as req:
        client.send_heartbeat("org-1", "ag-1", {"hostname": "box1", "os": "Windows"})
        _, kwargs = req.call_args
        mask_fields = [v for k, v in kwargs["params"] if k == "updateMask.fieldPaths"]
        assert "lastHeartbeat" in mask_fields
        assert "orgId" not in mask_fields
        assert "boundUid" not in mask_fields

    err_resp = MagicMock(ok=False, status_code=403, reason="Forbidden")
    with patch.object(client.session, "request", return_value=err_resp):
        with pytest.raises(FirestoreApiError) as exc_info:
            client.get_document("organizations/org-1/agents/ag-1")
        assert exc_info.value.category == "permission_denied"


def test_offline_queue_stats_and_command_lease(tmp_path: Path):
    q = OfflineQueue(tmp_path / "q.db", max_rows=2)
    q.enqueue("metrics", {"agentId": "a1"}, collected_at="2026-12-05T10:00:00Z")
    q.enqueue("metrics", {"agentId": "a1"}, collected_at="2026-12-05T10:01:00Z")
    q.enqueue("metrics", {"agentId": "a1"}, collected_at="2026-12-05T10:02:00Z")
    st = q.stats()
    assert st["queuedCount"] == 2
    assert st["droppedCount"] == 1
    assert st["oldestCollectedAt"] == "2026-12-05T10:01:00Z"

    assert q.claim_command("cmd-1") is True
    assert q.claim_command("cmd-1") is False
    q.record_command_outcome("cmd-1", "completed")


def test_ipc_integrations_persist_across_restarts(tmp_path: Path):
    cfg = AgentConfig(data_dir=tmp_path)
    token = "test-token-123456"
    r1 = build_default_ipc_router(cfg, token)
    res = json.loads(
        r1.handle_raw(
            json.dumps(
                {
                    "operation": "configure_integration",
                    "auth_token": token,
                    "params": {"integrationId": "int-1", "connector": "http", "target": "https://x.test"},
                }
            )
        )
    )
    assert res["ok"] is True

    # New router instance simulates service restart
    r2 = build_default_ipc_router(cfg, token)
    listed = json.loads(
        r2.handle_raw(json.dumps({"operation": "list_integrations", "auth_token": token, "params": {}}))
    )
    assert len(listed["data"]["configured"]) == 1
    assert listed["data"]["configured"][0]["integrationId"] == "int-1"


def test_trusted_enrollment_verifier_claims_valid_and_rejects_revoked():
    raw = "SNT1.trusted123"
    enr = {
        "orgId": "org-1",
        "agentId": "ag-1",
        "status": "pending",
        "tokenHash": FirebaseAuthClient.hash_enrollment_token(raw),
        "expiresAt": (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat(),
    }
    claim = TrustedEnrollmentVerifier.verify_and_prepare_claim(
        enr, {"status": "pending"}, raw, "uid-agent", "org-1", "ag-1"
    )
    assert claim["agentUpdate"]["boundUid"] == "uid-agent"

    with pytest.raises(ValueError, match="revoked"):
        TrustedEnrollmentVerifier.verify_and_prepare_claim(
            enr, {"status": "revoked"}, raw, "uid-agent", "org-1", "ag-1"
        )
