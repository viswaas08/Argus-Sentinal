from datetime import datetime, timedelta, timezone
from pathlib import Path

from argus_agent.security.allowlist import validate_remote_command

ROOT = Path(__file__).resolve().parents[2]


def test_no_gemini_keys_or_admin_sdk_in_frontend_or_agents():
    for folder in ["frontend/src", "connection-center/src", "src-tauri/src", "host_agent", "installers"]:
        for path in (ROOT / folder).rglob("*"):
            if path.is_file() and path.suffix in {".ts", ".tsx", ".py", ".ps1", ".sh", ".iss", ".rs"}:
                content = path.read_text(encoding="utf-8", errors="ignore")
                assert "GEMINI_API_KEY" not in content, f"GEMINI_API_KEY found in {path}"
                assert "ADAPTION_API_KEY" not in content, f"ADAPTION_API_KEY found in {path}"
                assert "firebase_admin" not in content, f"firebase_admin found in {path}"


def test_firestore_rules_forbid_plaintext_integration_secrets():
    rules = (ROOT / "firebase" / "firestore.rules").read_text(encoding="utf-8")
    assert "match /integrations/{integrationId}" in rules
    assert "!('password' in request.resource.data)" in rules
    assert "!('apiKey' in request.resource.data)" in rules
    assert "!('accessToken' in request.resource.data)" in rules


def test_cross_tenant_command_execution_denied():
    future = (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat()
    cmd = {
        "id": "cmd-x",
        "orgId": "org-victim",
        "agentId": "ag-1",
        "status": "approved",
        "approvedByUid": "attacker",
        "expiresAt": future,
        "action": "run_health_check",
        "target": "api",
    }
    res = validate_remote_command(cmd, expected_agent_id="ag-1", expected_org_id="org-other", allowed_services=[])
    assert res.valid is False
    assert "Organization mismatch" in res.reason
