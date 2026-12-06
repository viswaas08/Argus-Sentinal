from __future__ import annotations

import hashlib
import json
import re
import time
import uuid
from collections import deque
from datetime import datetime, timezone
from typing import Any, Deque, Dict, List, Optional
from pydantic import BaseModel, Field

from argus_runtime.ai.adaption_provider import AdaptionProvider
from argus_runtime.ai.provider import (
    AIProvider,
    AIResponse,
    DiagnosticAnalysisOutput,
    IncidentAnalysisOutput,
    ProviderAvailability,
)

_SENSITIVE_KEYS = {
    "password",
    "secret",
    "token",
    "apikey",
    "api_key",
    "refreshtoken",
    "idtoken",
    "privatekey",
    "enrollmentcode",
    "auth_token",
    "authorization",
}

_INLINE_SECRET_RE = [
    re.compile(r"(Bearer\s+)[A-Za-z0-9\-._~+/]+=*", re.IGNORECASE),
    re.compile(r"(SNT1\.[A-Za-z0-9]+)", re.IGNORECASE),
    re.compile(r"(AIza[0-9A-Za-z\-_]{20,})"),
    re.compile(r"((?:password|secret|token|api_key|auth_token)\s*[:=]\s*)\S+", re.IGNORECASE),
]


def redact_context(obj: Any) -> Any:
    """Recursively redacts secrets and PII tokens before sending telemetry to AI provider."""
    if isinstance(obj, dict):
        cleaned: Dict[str, Any] = {}
        for k, v in obj.items():
            if str(k).lower().replace("-", "_") in _SENSITIVE_KEYS:
                cleaned[k] = "[REDACTED]"
            else:
                cleaned[k] = redact_context(v)
        return cleaned
    if isinstance(obj, list):
        return [redact_context(item) for item in obj[:50]]
    if isinstance(obj, str):
        out = obj[:2000]
        for pat in _INLINE_SECRET_RE:
            if "SNT1" in pat.pattern:
                out = pat.sub("SNT1.[REDACTED]", out)
            elif "AIza" in pat.pattern:
                out = pat.sub("[REDACTED_KEY]", out)
            else:
                out = pat.sub(r"\1[REDACTED]", out)
        return out
    return obj


class AISettings(BaseModel):
    enabled: bool = True
    assistant_enabled: bool = True
    incident_analysis_enabled: bool = True
    diagnostics_enabled: bool = True
    max_requests_per_minute: int = 30
    configured_model: str = ""


class AIObservability(BaseModel):
    request_count: int = 0
    total_tokens: int = 0
    last_success_at: Optional[str] = None
    last_error: Optional[str] = None
    recent_events: List[Dict[str, Any]] = Field(default_factory=list)


class ArgusAIService:
    """Trusted server-side AI service enforcing tenant authorization, redaction, dedup, and observability."""

    def __init__(self, provider: Optional[AIProvider] = None, settings: Optional[AISettings] = None) -> None:
        self.provider: AIProvider = provider or AdaptionProvider()
        self.settings = settings or AISettings()
        self.observability = AIObservability()
        self._incident_cache: Dict[str, IncidentAnalysisOutput] = {}
        self._org_rate_windows: Dict[str, Deque[float]] = {}

    @staticmethod
    def authorize_tenant(
        actor_uid: str,
        actor_org_id: str,
        target_org_id: str,
        device_org_id: Optional[str] = None,
    ) -> None:
        if not actor_uid or not actor_org_id or actor_org_id != target_org_id:
            raise PermissionError("Unauthorized tenant access denied")
        if device_org_id is not None and device_org_id != target_org_id:
            raise PermissionError("Unauthorized device access denied across tenants")

    def _check_enabled_and_rate(self, org_id: str, feature: str) -> None:
        if not self.settings.enabled:
            raise RuntimeError("AI features are currently disabled by administrator")
        if feature == "assistant" and not self.settings.assistant_enabled:
            raise RuntimeError("Argus AI Assistant is disabled")
        if feature == "incident" and not self.settings.incident_analysis_enabled:
            raise RuntimeError("AI Incident Intelligence is disabled")
        if feature == "diagnostics" and not self.settings.diagnostics_enabled:
            raise RuntimeError("AI Diagnostics is disabled")

        now = time.monotonic()
        win = self._org_rate_windows.setdefault(org_id, deque())
        while win and now - win[0] > 60.0:
            win.popleft()
        if len(win) >= self.settings.max_requests_per_minute:
            raise RuntimeError("Organization AI rate limit exceeded; try again shortly")
        win.append(now)

    def _record_audit(
        self,
        request_id: str,
        feature: str,
        org_id: str,
        actor_uid: str,
        model: str,
        duration_ms: float,
        success: bool,
        tokens: int = 0,
        error: Optional[str] = None,
    ) -> None:
        now_iso = datetime.now(timezone.utc).isoformat()
        self.observability.request_count += 1
        self.observability.total_tokens += tokens
        if success:
            self.observability.last_success_at = now_iso
        elif error:
            self.observability.last_error = error[:240]

        event = {
            "requestId": request_id,
            "feature": feature,
            "orgId": org_id,
            "actorUid": actor_uid,
            "model": model,
            "durationMs": round(duration_ms, 2),
            "tokens": tokens,
            "success": success,
            "error": error[:180] if error else None,
            "timestamp": now_iso,
        }
        self.observability.recent_events = ([event] + self.observability.recent_events)[:25]

    def check_connectivity(self) -> ProviderAvailability:
        return self.provider.check_availability()

    def chat(
        self,
        actor_uid: str,
        actor_org_id: str,
        target_org_id: str,
        prompt: str,
        context: Dict[str, Any],
        history: Optional[List[Dict[str, str]]] = None,
        device_org_id: Optional[str] = None,
    ) -> AIResponse:
        self.authorize_tenant(actor_uid, actor_org_id, target_org_id, device_org_id)
        self._check_enabled_and_rate(target_org_id, "assistant")

        req_id = uuid.uuid4().hex[:12]
        safe_ctx = redact_context(context)
        t0 = time.perf_counter()
        try:
            res = self.provider.generate_response(prompt, safe_ctx, history)
            self._record_audit(
                req_id,
                "assistant",
                target_org_id,
                actor_uid,
                res.model,
                (time.perf_counter() - t0) * 1000,
                True,
                res.usage.total_tokens,
            )
            return res
        except Exception as exc:
            self._record_audit(
                req_id,
                "assistant",
                target_org_id,
                actor_uid,
                self.settings.configured_model or "adaption",
                (time.perf_counter() - t0) * 1000,
                False,
                error=str(exc),
            )
            raise

    def analyze_incident(
        self,
        actor_uid: str,
        actor_org_id: str,
        target_org_id: str,
        incident: Dict[str, Any],
        device_org_id: Optional[str] = None,
    ) -> tuple[IncidentAnalysisOutput, bool]:
        self.authorize_tenant(actor_uid, actor_org_id, target_org_id, device_org_id)
        self._check_enabled_and_rate(target_org_id, "incident")

        safe_inc = redact_context(incident)
        dedup_seed = json.dumps(
            {
                "orgId": target_org_id,
                "incidentKey": safe_inc.get("incidentKey") or safe_inc.get("id"),
                "anomalyType": safe_inc.get("anomalyType"),
                "target": safe_inc.get("target"),
                "evidence": safe_inc.get("evidence"),
            },
            sort_keys=True,
            default=str,
        )
        cache_key = hashlib.sha256(dedup_seed.encode("utf-8")).hexdigest()[:24]
        if cache_key in self._incident_cache:
            return self._incident_cache[cache_key], True

        req_id = uuid.uuid4().hex[:12]
        t0 = time.perf_counter()
        try:
            analysis = self.provider.analyze_incident(safe_inc)
            self._incident_cache[cache_key] = analysis
            self._record_audit(
                req_id,
                "incident_analysis",
                target_org_id,
                actor_uid,
                self.settings.configured_model or "adaption",
                (time.perf_counter() - t0) * 1000,
                True,
            )
            return analysis, False
        except Exception as exc:
            self._record_audit(
                req_id,
                "incident_analysis",
                target_org_id,
                actor_uid,
                self.settings.configured_model or "adaption",
                (time.perf_counter() - t0) * 1000,
                False,
                error=str(exc),
            )
            raise

    def analyze_diagnostics(
        self,
        actor_uid: str,
        actor_org_id: str,
        target_org_id: str,
        diagnostics_context: Dict[str, Any],
    ) -> DiagnosticAnalysisOutput:
        self.authorize_tenant(actor_uid, actor_org_id, target_org_id)
        self._check_enabled_and_rate(target_org_id, "diagnostics")

        req_id = uuid.uuid4().hex[:12]
        safe_ctx = redact_context(diagnostics_context)
        t0 = time.perf_counter()
        try:
            out = self.provider.analyze_diagnostics(safe_ctx)
            self._record_audit(
                req_id,
                "diagnostics_analysis",
                target_org_id,
                actor_uid,
                self.settings.configured_model or "adaption",
                (time.perf_counter() - t0) * 1000,
                True,
            )
            return out
        except Exception as exc:
            self._record_audit(
                req_id,
                "diagnostics_analysis",
                target_org_id,
                actor_uid,
                self.settings.configured_model or "adaption",
                (time.perf_counter() - t0) * 1000,
                False,
                error=str(exc),
            )
            raise
