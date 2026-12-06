import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "argus_runtime"))
sys.path.insert(0, str(ROOT / "host_agent"))

from argus_agent.connectors.local_http import (  # noqa: E402
    HostAgentHttpJob,
    LocalConnectorPolicyError,
    sanitize_response_headers,
    validate_host_agent_http_job,
)
from argus_runtime.connectors.rest_connector import (  # noqa: E402
    PaginationConfig,
    RestEndpointSpec,
    execute_paginated_rest_call,
    normalize_integration_event,
    transition_lifecycle,
)
from argus_runtime.connectors.secret_store import LocalSecretStore  # noqa: E402


def test_local_secret_store_roundtrip_and_delete(tmp_path: Path) -> None:
    store = LocalSecretStore(tmp_path / "secrets")
    meta = store.set_secret(
        "conn_1_token",
        {"token": "top-secret-abc"},
        provider="custom-rest",
        credential_type="bearer",
    )
    assert meta.secret_ref == "conn_1_token"
    loaded = store.get_secret("conn_1_token")
    assert loaded["token"] == "top-secret-abc"
    assert store.delete_secret("conn_1_token") is True
    with pytest.raises(ValueError):
        store.get_secret("conn_1_token")


def test_lifecycle_transitions() -> None:
    state = transition_lifecycle("draft", "testing")
    state = transition_lifecycle(state, "active")
    state = transition_lifecycle(state, "revoked")
    with pytest.raises(ValueError):
        transition_lifecycle(state, "active")


def test_paginated_rest_429_retry_and_cursor_dedup() -> None:
    calls = []
    sleeps = []

    def fake_transport(method: str, url: str, _timeout: float):
        calls.append((method, url))
        if len(calls) == 1:
            return {"ok": False, "status": 429, "headers": {"Retry-After": "1"}}
        if "cursor=c2" in url:
            # Repeat same cursor to verify loop termination
            return {"ok": True, "status": 200, "headers": {}, "bodyJson": {"next_cursor": "c2"}}
        return {"ok": True, "status": 200, "headers": {}, "bodyJson": {"next_cursor": "c2"}}

    spec = RestEndpointSpec(
        endpoint_id="events",
        method="GET",
        relative_path="/api/events",
        pagination=PaginationConfig(mode="cursor", max_pages=5),
    )
    res = execute_paginated_rest_call(
        "https://api.example.com",
        spec,
        fake_transport,
        sleep_fn=lambda d: sleeps.append(d),
    )
    assert res["ok"] is True
    assert sleeps == [1.0]
    assert res["pageCount"] == 2  # stops on repeated cursor c2


def test_write_endpoint_never_auto_retries() -> None:
    attempts = 0

    def fake_transport(_method: str, _url: str, _timeout: float):
        nonlocal attempts
        attempts += 1
        return {"ok": False, "status": 503, "headers": {}}

    spec = RestEndpointSpec(
        endpoint_id="create-ticket",
        method="POST",
        relative_path="/tickets",
        is_write=True,
        max_retries=3,
    )
    res = execute_paginated_rest_call("https://api.example.com", spec, fake_transport, sleep_fn=lambda _: None)
    assert res["ok"] is False
    assert attempts == 1


def test_normalize_integration_event_marks_simulated_mock_db() -> None:
    ev = normalize_integration_event(
        org_id="org-1",
        integration_id="int-sim-1",
        provider_id="custom-rest",
        endpoint_id="mock-db-health",
        response_payload={"ok": True, "status": 200, "elapsedMs": 12.4},
        is_simulated=True,
    )
    assert ev["simulated"] is True
    assert ev["redacted"] is True
    assert ev["httpStatus"] == 200


def test_host_agent_local_http_job_policy() -> None:
    job = HostAgentHttpJob(
        job_id="job-1",
        org_id="org-1",
        agent_id="agent-machine-1",
        machine_id="machine-1",
        base_url="http://localhost:8080",
        relative_path="/api/health",
        method="GET",
        expires_at=2_000_000_000,
        allowed_paths=["/api/health", "/api/status", "/api/mock-db/health"],
    )
    url = validate_host_agent_http_job(
        job,
        bound_org_id="org-1",
        bound_agent_id="agent-machine-1",
        bound_machine_id="machine-1",
        now_ts=1_700_000_000,
    )
    assert url == "http://localhost:8080/api/health"

    # Cross-tenant denied
    with pytest.raises(LocalConnectorPolicyError):
        validate_host_agent_http_job(
            job,
            bound_org_id="org-2",
            bound_agent_id="agent-machine-1",
            bound_machine_id="machine-1",
            now_ts=1_700_000_000,
        )

    # Expired job denied
    with pytest.raises(LocalConnectorPolicyError):
        validate_host_agent_http_job(
            HostAgentHttpJob(**{**job.__dict__, "expires_at": 1_000}),
            bound_org_id="org-1",
            bound_agent_id="agent-machine-1",
            bound_machine_id="machine-1",
            now_ts=1_700_000_000,
        )

    # Disallowed path denied
    with pytest.raises(LocalConnectorPolicyError):
        validate_host_agent_http_job(
            HostAgentHttpJob(**{**job.__dict__, "relative_path": "/admin/shutdown"}),
            bound_org_id="org-1",
            bound_agent_id="agent-machine-1",
            bound_machine_id="machine-1",
            now_ts=1_700_000_000,
        )

    redacted = sanitize_response_headers({"Authorization": "Bearer abc", "Content-Type": "application/json"})
    assert redacted["Authorization"] == "[REDACTED]"
