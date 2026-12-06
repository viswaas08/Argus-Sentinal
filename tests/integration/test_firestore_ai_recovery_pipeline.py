from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from http.server import ThreadingHTTPServer
from typing import Any, Dict

import pytest

from argus_agent.recovery.executor import execute_approved_command
from argus_agent.storage.offline_queue import OfflineQueue
from argus_runtime.ai.http_server import create_ai_http_handler
from argus_runtime.ai.pipeline import IntelligentOpsPipeline
from argus_runtime.ai.provider import AIProvider, AIResponse, IncidentAnalysisOutput, ProviderAvailability
from argus_runtime.ai.service import ArgusAIService
from argus_runtime.auth.verifier import AuthenticationError, VerifiedHumanPrincipal, VerifiedServicePrincipal
from argus_runtime.ingestion.host_state_store import HostStateStore
from argus_runtime.ingestion.metric_event_handler import MetricEventHandler
from argus_runtime.ingestion.telemetry_normalizer import TelemetryValidationError, normalize_metric_payload
from argus_runtime.storage.firestore_repo import InMemoryFirestoreRepository


class _FakeAdaptionProvider(AIProvider):
    def __init__(self, fail: bool = False) -> None:
        self.fail = fail
        self.calls = 0

    def check_availability(self) -> ProviderAvailability:
        return ProviderAvailability(available=not self.fail, provider="adaption", model="adaption-test")

    def generate_response(self, prompt: str, context: Dict[str, Any] | None = None, history: list | None = None) -> AIResponse:
        self.calls += 1
        if self.fail:
            raise TimeoutError("Adaption timeout")
        return AIResponse(content="Pre-checks ok; verify service status=running.", model="adaption-test", provider="adaption")

    def analyze_incident(self, incident: Dict[str, Any]) -> IncidentAnalysisOutput:
        self.calls += 1
        if self.fail:
            raise TimeoutError("Adaption timeout")
        return IncidentAnalysisOutput(
            incident_summary=f"Service issue on {incident.get('target')}",
            severity=str(incident.get("severity", "high")),
            probable_root_cause="Service stopped unexpectedly",
            confirmed_facts=["Service state is stopped"],
            ai_hypotheses=["Process crashed"],
            supporting_evidence=["telemetry"],
            confidence_level=0.88,
            recommended_investigation_steps=["Check host-agent.log"],
            recommended_remediation="Restart service",
            related_references=[],
        )

    def analyze_diagnostics(self, diagnostics_context: Dict[str, Any]):
        raise NotImplementedError

    def summarize_system_health(self, health_context: Dict[str, Any]) -> AIResponse:
        return AIResponse(content="System health summary", model="adaption-test", provider="adaption")


class _FakeTokenVerifier:
    def verify_human_token(self, id_token: str) -> VerifiedHumanPrincipal:
        if id_token == "valid-owner-token-1234567890":
            return VerifiedHumanPrincipal(uid="uid-owner", email="owner@acme.com")
        if id_token == "valid-viewer-token-1234567890":
            return VerifiedHumanPrincipal(uid="uid-viewer", email="viewer@acme.com")
        raise AuthenticationError("Invalid Firebase ID token")

    def verify_service_oidc_token(self, bearer_token: str, expected_audience: str = "") -> VerifiedServicePrincipal:
        if bearer_token == "valid-oidc-service-token-12345":
            return VerifiedServicePrincipal(subject="svc-1", email="trigger@argus-sentinal.iam.gserviceaccount.com")
        raise AuthenticationError("Invalid OIDC token")


def _http_post(url: str, token: str, body: Dict[str, Any]) -> tuple[int, Dict[str, Any]]:
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        return exc.code, json.loads(exc.read().decode("utf-8"))


def test_normalizer_and_host_state_handle_partial_stale_out_of_order():
    now = datetime(2026, 12, 5, 12, 0, 0, tzinfo=timezone.utc)
    store = HostStateStore(staleness_windows_s={"cpu": 60, "services": 60})

    # Newer CPU spike
    n_new = normalize_metric_payload(
        "org-1",
        "m1",
        {"orgId": "org-1", "agentId": "ag-1", "timestamp": now.isoformat(), "cpuPercent": 95.0},
    )
    snap1 = store.merge(n_new, now=now)
    assert snap1["cpu"]["totalPercent"] == 95.0
    assert "memory" not in snap1  # missing never fabricated as 0

    # Out-of-order older CPU event must not overwrite newer CPU 95.0
    older_ts = (now - timedelta(seconds=30)).isoformat()
    n_old = normalize_metric_payload(
        "org-1",
        "m0",
        {"orgId": "org-1", "agentId": "ag-1", "timestamp": older_ts, "cpuPercent": 12.0},
    )
    snap2 = store.merge(n_old, now=now)
    assert snap2["cpu"]["totalPercent"] == 95.0

    # Stale event excluded after staleness window
    snap_stale = store.merge(n_new, now=now + timedelta(seconds=120))
    assert "cpu" not in snap_stale
    assert "cpu" in snap_stale["staleCategories"]

    with pytest.raises(TelemetryValidationError):
        normalize_metric_payload("org-1", "bad", {"orgId": "org-evil", "agentId": "ag-1", "timestamp": now.isoformat(), "cpuPercent": 10})


def test_http_server_rejects_arbitrary_bearer_and_spoofed_body_claims():
    repo = InMemoryFirestoreRepository()
    repo._set("organizations/org-1/members/uid-owner", {"uid": "uid-owner", "orgId": "org-1", "role": "owner", "status": "active"})
    repo._set("organizations/org-1/members/uid-viewer", {"uid": "uid-viewer", "orgId": "org-1", "role": "viewer", "status": "active"})

    svc = ArgusAIService(provider=_FakeAdaptionProvider())
    handler_cls = create_ai_http_handler(svc, token_verifier=_FakeTokenVerifier(), repo=repo)
    srv = ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    base = f"http://127.0.0.1:{srv.server_address[1]}"
    try:
        # Arbitrary non-empty Bearer token rejected
        code, _ = _http_post(f"{base}/api/ai/test", "arbitrary-non-empty-bearer-token", {"orgId": "org-1"})
        assert code == 401

        # Invalid OIDC token rejected on internal ingress
        code2, _ = _http_post(f"{base}/internal/events/metric-created", "valid-owner-token-1234567890", {"orgId": "org-1"})
        assert code2 == 401

        # Viewer spoofing actorUid/role in body cannot change AI settings
        code3, _ = _http_post(
            f"{base}/api/ai/settings",
            "valid-viewer-token-1234567890",
            {"orgId": "org-1", "actorUid": "uid-owner", "role": "owner", "settings": {"enabled": False}},
        )
        assert code3 == 403
    finally:
        srv.shutdown()
        srv.server_close()


def test_full_end_to_end_firestore_ai_approval_execution_verification(tmp_path):
    repo = InMemoryFirestoreRepository()
    repo._set("organizations/org-1/members/uid-owner", {"uid": "uid-owner", "orgId": "org-1", "role": "owner", "status": "active"})
    repo._set("organizations/org-1/agents/ag-1", {"orgId": "org-1", "agentId": "ag-1", "os": "windows", "status": "active", "boundUid": "uid-agent-1"})

    provider = _FakeAdaptionProvider(fail=False)
    pipeline = IntelligentOpsPipeline(ArgusAIService(provider=provider))
    handler = MetricEventHandler(repo, pipeline)
    now = datetime.now(timezone.utc)

    # 1. Metric event creates incident + AI analysis + pending_approval plan
    metric_payload = {
        "orgId": "org-1",
        "agentId": "ag-1",
        "timestamp": now.isoformat(),
        "applications": [{"id": "app-1", "name": "api-health", "available": False}],
    }
    res1 = handler.handle_metric_event("org-1", "m-1", metric_payload, event_id="evt-1", now=now)
    assert res1["status"] == "completed"
    assert len(res1["persisted"]) == 1
    ids = res1["persisted"][0]

    # Duplicate event delivery skipped
    dup = handler.handle_metric_event("org-1", "m-1", metric_payload, event_id="evt-1", now=now)
    assert dup["status"] == "duplicate_skipped"

    inc_doc = repo._get(f"organizations/org-1/incidents/{ids['incidentId']}")
    ana_doc = repo._get(f"organizations/org-1/ai_analyses/{ids['analysisId']}")
    plan_doc = repo._get(f"organizations/org-1/recovery_plans/{ids['planId']}")
    assert inc_doc["status"] == "open"
    assert ana_doc["advisoryOnly"] is True and ana_doc["analysisStatus"] == "completed"
    assert plan_doc["status"] == "pending_approval"

    # 2. Transactional approval creates exactly one remote_command + audit log; replay is idempotent
    dec1 = repo.decide_recovery_plan("org-1", ids["planId"], approve=True, actor_uid="uid-owner", actor_role="owner", correlation_id="corr-app")
    dec2 = repo.decide_recovery_plan("org-1", ids["planId"], approve=True, actor_uid="uid-owner", actor_role="owner", correlation_id="corr-app")
    assert dec1["idempotent"] is False
    assert dec2["idempotent"] is True
    assert dec1["command"]["commandId"] == dec2["command"]["commandId"]

    # 3. Host Agent claims & executes command once
    cmd = {**dec1["command"], "id": dec1["command"]["commandId"]}
    queue = OfflineQueue(tmp_path / "agent.db")
    outcome = execute_approved_command(cmd, agent_id="ag-1", org_id="org-1", allowed_services=[], queue=queue, http_endpoints=[])
    assert outcome["status"] in {"completed", "failed"}
    dup_outcome = execute_approved_command(cmd, agent_id="ag-1", org_id="org-1", allowed_services=[], queue=queue, http_endpoints=[])
    assert dup_outcome["status"] == "rejected"

    # 4. Stale telemetry yields verification_pending; fresh healthy telemetry resolves incident
    pending_ver = handler.verify_command_execution(
        org_id="org-1",
        agent_id="ag-1",
        plan_id=ids["planId"],
        incident_id=ids["incidentId"],
        command_id=cmd["id"],
        target="api-health",
        executed_at_iso=(now + timedelta(seconds=5)).isoformat(),
        before_telemetry=metric_payload,
    )
    assert pending_ver["status"] == "verification_pending"

    fresh_ts = (now + timedelta(seconds=15)).isoformat()
    repo._set(
        "organizations/org-1/metrics/m-fresh",
        {
            "orgId": "org-1",
            "agentId": "ag-1",
            "timestamp": fresh_ts,
            "applications": [{"id": "app-1", "name": "api-health", "available": True}],
        },
    )
    ver_done = handler.verify_command_execution(
        org_id="org-1",
        agent_id="ag-1",
        plan_id=ids["planId"],
        incident_id=ids["incidentId"],
        command_id=cmd["id"],
        target="api-health",
        executed_at_iso=(now + timedelta(seconds=5)).isoformat(),
        before_telemetry=metric_payload,
    )
    assert ver_done["outcome"] == "recovered"
    assert repo._get(f"organizations/org-1/recovery_plans/{ids['planId']}")["status"] == "completed"
    assert repo._get(f"organizations/org-1/incidents/{ids['incidentId']}")["status"] == "resolved"


def test_deterministic_incident_still_persisted_when_adaption_fails():
    repo = InMemoryFirestoreRepository()
    repo._set("organizations/org-1/agents/ag-1", {"orgId": "org-1", "agentId": "ag-1", "os": "linux", "status": "active"})
    handler = MetricEventHandler(repo, IntelligentOpsPipeline(ArgusAIService(provider=_FakeAdaptionProvider(fail=True))))
    now = datetime.now(timezone.utc)
    res = handler.handle_metric_event(
        "org-1",
        "m-fail",
        {"orgId": "org-1", "agentId": "ag-1", "timestamp": now.isoformat(), "cpuPercent": 96.0},
        event_id="evt-fail",
        now=now,
    )
    assert res["status"] == "completed"
    inc_id = res["persisted"][0]["incidentId"]
    ana = repo._get(f"organizations/org-1/ai_analyses/{inc_id}")
    assert ana["analysisStatus"] == "unavailable"
    assert repo._get(f"organizations/org-1/incidents/{inc_id}")["status"] == "open"
