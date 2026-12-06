from __future__ import annotations

import json
import os
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Optional

from argus_runtime.ai.pipeline import IntelligentOpsPipeline
from argus_runtime.ai.service import AISettings, ArgusAIService
from argus_runtime.api_gateway import (
    CredentialVault,
    GatewayRequest,
    GatewayRequestError,
    SSRFBlockedError,
    execute_gateway_request,
)
from argus_runtime.auth.machine_enrollment import MachineEnrollmentBroker, MachineEnrollmentError
from argus_runtime.auth.verifier import AuthenticationError, FirebaseAdminTokenVerifier, TokenVerifier
from argus_runtime.ingestion.metric_event_handler import MetricEventHandler
from argus_runtime.storage.firestore_repo import (
    ConflictError,
    FirebaseAdminFirestoreRepository,
    FirestoreRepository,
    NotFoundError,
)


def load_runtime_env() -> None:
    env_path = Path(__file__).resolve().parents[2] / ".env"
    if not env_path.is_file():
        return
    for line in env_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip())


def create_ai_http_handler(
    ai_service: ArgusAIService,
    allowed_origin: str = "http://localhost:5173",
    token_verifier: Optional[TokenVerifier] = None,
    repo: Optional[FirestoreRepository] = None,
    event_handler: Optional[MetricEventHandler] = None,
):
    verifier = token_verifier or FirebaseAdminTokenVerifier()
    pipeline = IntelligentOpsPipeline(ai_service=ai_service)
    enrollment_broker = MachineEnrollmentBroker()

    def _get_repo() -> FirestoreRepository:
        nonlocal repo
        if repo is None:
            repo = FirebaseAdminFirestoreRepository()
        return repo

    def _get_handler() -> MetricEventHandler:
        nonlocal event_handler
        if event_handler is None:
            event_handler = MetricEventHandler(_get_repo(), pipeline)
        return event_handler

    class AIHandler(BaseHTTPRequestHandler):
        def _send_json(self, code: int, payload: Dict[str, Any], corr_id: str = "") -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", allowed_origin)
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Correlation-Id")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            if corr_id:
                self.send_header("X-Correlation-Id", corr_id)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self) -> None:
            self._send_json(200, {"ok": True})

        def _read_body(self) -> Dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0"))
            if length > 65536:
                raise ValueError("Request payload exceeds 64KB limit")
            raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            parsed = json.loads(raw)
            if not isinstance(parsed, dict):
                raise ValueError("Request body must be a JSON object")
            return parsed

        def _extract_bearer(self) -> str:
            auth_header = self.headers.get("Authorization", "")
            if not auth_header.startswith("Bearer "):
                raise AuthenticationError("Bearer token required")
            return auth_header[len("Bearer ") :].strip()

        def _require_human_member(self, target_org_id: str) -> tuple[str, str]:
            token = self._extract_bearer()
            principal = verifier.verify_human_token(token)
            if not target_org_id:
                raise ValueError("orgId is required")
            if principal.platform_admin:
                return principal.uid, "owner"
            member = _get_repo().get_member(target_org_id, principal.uid)
            if not member or member.get("status") != "active":
                raise PermissionError(f"User is not an active member of organization '{target_org_id}'")
            return principal.uid, str(member.get("role", "viewer"))

        def do_GET(self) -> None:
            if self.path == "/healthz":
                self._send_json(200, {"ok": True, "service": "argus-ai-runtime", "deploymentMode": "local_service", "cloudRunRequired": False})
                return
            if self.path == "/api/runtime/health":
                try:
                    token = self._extract_bearer()
                    verifier.verify_human_token(token)
                except AuthenticationError as exc:
                    self._send_json(401, {"error": str(exc)})
                    return
                avail = ai_service.check_connectivity()
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "service": "ArgusRuntime",
                        "deploymentMode": "local_service",
                        "cloudRunRequired": False,
                        "availability": avail.model_dump(),
                        "observability": ai_service.observability.model_dump(),
                    },
                )
                return
            if self.path == "/api/ai/settings":
                try:
                    token = self._extract_bearer()
                    verifier.verify_human_token(token)
                except AuthenticationError as exc:
                    self._send_json(401, {"error": str(exc)})
                    return
                avail = ai_service.check_connectivity()
                self._send_json(
                    200,
                    {
                        "settings": ai_service.settings.model_dump(),
                        "observability": ai_service.observability.model_dump(),
                        "availability": avail.model_dump(),
                    },
                )
                return
            self._send_json(404, {"error": "Not found"})

        def do_POST(self) -> None:
            corr = self.headers.get("X-Correlation-Id") or f"http-{uuid.uuid4().hex[:10]}"
            try:
                body = self._read_body()

                # Trusted service-to-service Firestore event ingress
                if self.path == "/internal/events/metric-created":
                    token = self._extract_bearer()
                    verifier.verify_service_oidc_token(token)
                    org_id = str(body.get("orgId", ""))
                    metric_id = str(body.get("metricId", ""))
                    event_id = str(body.get("eventId", ""))
                    payload = body.get("payload") or {}
                    res = _get_handler().handle_metric_event(
                        org_id=org_id,
                        metric_id=metric_id,
                        payload=payload,
                        event_id=event_id,
                        correlation_id=corr,
                    )
                    self._send_json(200, res, corr_id=corr)
                    return

                target_org_id = str(body.get("orgId", ""))
                actor_uid, actor_role = self._require_human_member(target_org_id)

                if self.path == "/api/ai/chat":
                    res = ai_service.chat(
                        actor_uid=actor_uid,
                        actor_org_id=target_org_id,
                        target_org_id=target_org_id,
                        prompt=str(body.get("prompt", "")),
                        context=body.get("context") or {},
                        history=body.get("history") or [],
                        device_org_id=body.get("deviceOrgId"),
                    )
                    self._send_json(200, res.model_dump(), corr_id=corr)
                    return

                if self.path == "/api/ai/incident":
                    incident = body.get("incident") or {}
                    out, cached = ai_service.analyze_incident(
                        actor_uid=actor_uid,
                        actor_org_id=target_org_id,
                        target_org_id=target_org_id,
                        incident=incident,
                        device_org_id=body.get("deviceOrgId"),
                    )
                    self._send_json(200, {"analysis": out.model_dump(), "cached": cached, "correlationId": corr}, corr_id=corr)
                    return

                if self.path == "/api/ai/diagnostics":
                    out = ai_service.analyze_diagnostics(
                        actor_uid=actor_uid,
                        actor_org_id=target_org_id,
                        target_org_id=target_org_id,
                        diagnostics_context=body.get("diagnostics") or {},
                    )
                    self._send_json(200, out.model_dump(), corr_id=corr)
                    return

                if self.path == "/api/ai/settings":
                    if actor_role not in {"owner", "admin"}:
                        raise PermissionError("Only workspace owner or admin may update AI settings")
                    ai_service.settings = AISettings.model_validate(body.get("settings") or {})
                    self._send_json(200, {"settings": ai_service.settings.model_dump()}, corr_id=corr)
                    return

                if self.path == "/api/ai/test":
                    avail = ai_service.check_connectivity()
                    self._send_json(200, avail.model_dump(), corr_id=corr)
                    return

                if self.path == "/api/recovery/decide":
                    plan_id = str(body.get("planId", ""))
                    approve = bool(body.get("approve", False))
                    if not plan_id:
                        raise ValueError("planId is required")
                    result = _get_repo().decide_recovery_plan(
                        org_id=target_org_id,
                        plan_id=plan_id,
                        approve=approve,
                        actor_uid=actor_uid,
                        actor_role=actor_role,
                        correlation_id=corr,
                    )
                    self._send_json(200, {**result, "correlationId": corr}, corr_id=corr)
                    return

                if self.path == "/api/recovery/verify":
                    res = _get_handler().verify_command_execution(
                        org_id=target_org_id,
                        agent_id=str(body.get("agentId", "")),
                        plan_id=str(body.get("planId", "")),
                        incident_id=str(body.get("incidentId", "")),
                        command_id=str(body.get("commandId", "")),
                        target=str(body.get("target", "")),
                        executed_at_iso=str(body.get("executedAt", "")),
                        before_telemetry=body.get("beforeTelemetry") or {},
                        timed_out=bool(body.get("timedOut", False)),
                        correlation_id=corr,
                    )
                    self._send_json(200, {**res, "correlationId": corr}, corr_id=corr)
                    return

                if self.path == "/api/gateway/request":
                    gateway_req = GatewayRequest(
                        url=str(body.get("url", "")),
                        method=str(body.get("method", "GET")),
                        headers=dict(body.get("headers") or {}),
                        body=body.get("body"),
                        allowed_domains=list(body.get("allowedDomains") or []),
                        credential_ref=str(body.get("credentialRef", "")),
                        timeout_seconds=float(body.get("timeoutSeconds") or 15.0),
                        allow_http=bool(body.get("allowHttp", False)),
                    )
                    if gateway_req.method.upper() in {"POST", "PUT", "PATCH", "DELETE"} and actor_role not in {"owner", "admin", "manager"}:
                        raise PermissionError("Write API gateway operations require manager, admin, or owner role")
                    result = execute_gateway_request(gateway_req, vault=CredentialVault())
                    self._send_json(200, {**result, "correlationId": corr}, corr_id=corr)
                    return

                if self.path == "/api/enrollment/claim":
                    if actor_role not in {"owner", "admin", "manager"}:
                        raise PermissionError("Insufficient organization role to enroll machines")
                    claimed = enrollment_broker.claim_enrollment(
                        org_id=target_org_id,
                        session_id=str(body.get("sessionId", "")),
                        raw_token=str(body.get("token", "")),
                        actor_uid=actor_uid,
                        actor_email=str(body.get("actorEmail", "")),
                        machine_id=str(body.get("machineId", "")),
                        machine_name=str(body.get("machineName", "")),
                        os_name=str(body.get("os", "")),
                        raw_fingerprint=str(body.get("fingerprint", "")),
                        agent_version=str(body.get("agentVersion", "1.0.10")),
                    )
                    self._send_json(200, {**claimed, "correlationId": corr}, corr_id=corr)
                    return

                if self.path == "/api/enrollment/rotate":
                    if actor_role not in {"owner", "admin"}:
                        raise PermissionError("Only workspace owner or admin may rotate machine credentials")
                    rotated = enrollment_broker.rotate_credential(
                        org_id=target_org_id,
                        agent_id=str(body.get("agentId", "")),
                        actor_uid=actor_uid,
                    )
                    self._send_json(200, {**rotated, "correlationId": corr}, corr_id=corr)
                    return

                if self.path == "/api/enrollment/revoke":
                    if actor_role not in {"owner", "admin"}:
                        raise PermissionError("Only workspace owner or admin may revoke agents")
                    revoked = enrollment_broker.revoke_agent(
                        org_id=target_org_id,
                        agent_id=str(body.get("agentId", "")),
                        actor_uid=actor_uid,
                    )
                    self._send_json(200, {**revoked, "correlationId": corr}, corr_id=corr)
                    return

                self._send_json(404, {"error": "Not found"}, corr_id=corr)
            except MachineEnrollmentError as exc:
                self._send_json(400, {"error": str(exc), "correlationId": corr}, corr_id=corr)
            except AuthenticationError as exc:
                self._send_json(401, {"error": str(exc), "correlationId": corr}, corr_id=corr)
            except PermissionError as exc:
                self._send_json(403, {"error": str(exc), "correlationId": corr}, corr_id=corr)
            except NotFoundError as exc:
                self._send_json(404, {"error": str(exc), "correlationId": corr}, corr_id=corr)
            except ConflictError as exc:
                self._send_json(409, {"error": str(exc), "correlationId": corr}, corr_id=corr)
            except SSRFBlockedError as exc:
                self._send_json(400, {"error": str(exc), "blockedBy": "ssrf_policy", "correlationId": corr}, corr_id=corr)
            except GatewayRequestError as exc:
                self._send_json(502, {"error": str(exc), "correlationId": corr}, corr_id=corr)
            except ValueError as exc:
                self._send_json(400, {"error": str(exc), "correlationId": corr}, corr_id=corr)
            except Exception:
                self._send_json(500, {"error": "Internal AI runtime error", "correlationId": corr}, corr_id=corr)

        def log_message(self, format: str, *args: object) -> None:
            return

    return AIHandler


def run_ai_server(host: str = "127.0.0.1", port: int = 8787) -> None:
    load_runtime_env()
    svc = ArgusAIService()
    allowed_origin = os.environ.get("ARGUS_CORS_ORIGIN", "http://localhost:5173")
    handler = create_ai_http_handler(svc, allowed_origin=allowed_origin)
    server = ThreadingHTTPServer((host, port), handler)
    server.serve_forever()
