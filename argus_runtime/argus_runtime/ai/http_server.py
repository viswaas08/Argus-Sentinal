from __future__ import annotations

import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict

from argus_runtime.ai.service import AISettings, ArgusAIService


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


def create_ai_http_handler(ai_service: ArgusAIService, allowed_origin: str = "*"):
    class AIHandler(BaseHTTPRequestHandler):
        def _send_json(self, code: int, payload: Dict[str, Any]) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", allowed_origin)
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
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
            return json.loads(raw)

        def do_GET(self) -> None:
            if self.path == "/api/ai/settings":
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
            auth_header = self.headers.get("Authorization", "")
            if not auth_header.startswith("Bearer ") or len(auth_header) < 16:
                self._send_json(401, {"error": "Authenticated Firebase Bearer token required"})
                return

            try:
                body = self._read_body()
                actor_uid = str(body.get("actorUid", ""))
                actor_org_id = str(body.get("actorOrgId", ""))
                target_org_id = str(body.get("orgId", ""))

                if self.path == "/api/ai/chat":
                    res = ai_service.chat(
                        actor_uid=actor_uid,
                        actor_org_id=actor_org_id,
                        target_org_id=target_org_id,
                        prompt=str(body.get("prompt", "")),
                        context=body.get("context") or {},
                        history=body.get("history") or [],
                        device_org_id=body.get("deviceOrgId"),
                    )
                    self._send_json(200, res.model_dump())
                    return

                if self.path == "/api/ai/incident":
                    out, cached = ai_service.analyze_incident(
                        actor_uid=actor_uid,
                        actor_org_id=actor_org_id,
                        target_org_id=target_org_id,
                        incident=body.get("incident") or {},
                        device_org_id=body.get("deviceOrgId"),
                    )
                    self._send_json(200, {"analysis": out.model_dump(), "cached": cached})
                    return

                if self.path == "/api/ai/diagnostics":
                    out = ai_service.analyze_diagnostics(
                        actor_uid=actor_uid,
                        actor_org_id=actor_org_id,
                        target_org_id=target_org_id,
                        diagnostics_context=body.get("diagnostics") or {},
                    )
                    self._send_json(200, out.model_dump())
                    return

                if self.path == "/api/ai/settings":
                    if body.get("role") not in {"owner", "admin"}:
                        raise PermissionError("Only workspace owner or admin may update AI settings")
                    ai_service.settings = AISettings.model_validate(body.get("settings") or {})
                    self._send_json(200, {"settings": ai_service.settings.model_dump()})
                    return

                if self.path == "/api/ai/test":
                    avail = ai_service.check_connectivity()
                    self._send_json(200, avail.model_dump())
                    return

                self._send_json(404, {"error": "Not found"})
            except PermissionError as exc:
                self._send_json(403, {"error": str(exc)})
            except Exception as exc:
                self._send_json(400, {"error": str(exc)})

        def log_message(self, format: str, *args: object) -> None:
            return

    return AIHandler


def run_ai_server(host: str = "127.0.0.1", port: int = 8787) -> None:
    load_runtime_env()
    svc = ArgusAIService()
    handler = create_ai_http_handler(svc, allowed_origin=os.environ.get("ARGUS_CORS_ORIGIN", "*"))
    server = ThreadingHTTPServer((host, port), handler)
    server.serve_forever()
