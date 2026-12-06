"""Host Agent local HTTP connector executor for machine-local/private-LAN endpoints."""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Set

REDACTED_HEADERS: Set[str] = {
    "authorization",
    "proxy-authorization",
    "cookie",
    "set-cookie",
    "x-api-key",
    "x-auth-token",
}


class LocalConnectorPolicyError(PermissionError):
    """Raised when a local connector job violates agent binding, expiry, or allowlist policy."""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        raise LocalConnectorPolicyError(f"Redirects are disabled for local connector jobs ('{newurl}')")


@dataclass(frozen=True)
class HostAgentHttpJob:
    job_id: str
    org_id: str
    agent_id: str
    machine_id: str
    base_url: str
    relative_path: str
    method: str = "GET"
    expires_at: int = 0
    allowed_methods: List[str] = field(default_factory=lambda: ["GET", "HEAD"])
    allowed_paths: List[str] = field(default_factory=list)
    timeout_seconds: float = 15.0
    max_response_bytes: int = 2 * 1024 * 1024


def sanitize_response_headers(headers: Dict[str, str]) -> Dict[str, str]:
    out: Dict[str, str] = {}
    for k, v in (headers or {}).items():
        out[k] = "[REDACTED]" if k.strip().lower() in REDACTED_HEADERS else str(v)
    return out


def validate_host_agent_http_job(
    job: HostAgentHttpJob,
    *,
    bound_org_id: str,
    bound_agent_id: str,
    bound_machine_id: str,
    now_ts: Optional[int] = None,
) -> str:
    """Validate tenant binding, machine identity, expiry, method, and path before local execution."""
    if job.org_id != bound_org_id:
        raise LocalConnectorPolicyError("Organization mismatch on local connector job")
    if job.agent_id != bound_agent_id or job.machine_id != bound_machine_id:
        raise LocalConnectorPolicyError("Agent/machine binding mismatch on local connector job")

    current = int(time.time()) if now_ts is None else now_ts
    if job.expires_at and current > job.expires_at:
        raise LocalConnectorPolicyError("Local connector job is expired")

    method = job.method.strip().upper()
    allowed_methods = {m.strip().upper() for m in job.allowed_methods}
    if method not in allowed_methods or method not in {"GET", "HEAD", "POST"}:
        raise LocalConnectorPolicyError(f"HTTP method '{method}' not permitted for local connector job")

    parsed = urllib.parse.urlparse(job.base_url.strip())
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
        raise LocalConnectorPolicyError("Invalid base_url scheme or host")

    rel = "/" + job.relative_path.lstrip("/")
    if ".." in rel or "://" in job.relative_path:
        raise LocalConnectorPolicyError("Path traversal or scheme injection blocked in relative_path")
    if job.allowed_paths and rel not in set(job.allowed_paths):
        raise LocalConnectorPolicyError(f"Path '{rel}' is not in connector allowed_paths")

    return f"{job.base_url.rstrip('/')}{rel}"


def execute_host_agent_http_job(
    job: HostAgentHttpJob,
    *,
    bound_org_id: str,
    bound_agent_id: str,
    bound_machine_id: str,
) -> Dict[str, Any]:
    """Execute a validated local HTTP job on the bound Host Agent machine."""
    target_url = validate_host_agent_http_job(
        job,
        bound_org_id=bound_org_id,
        bound_agent_id=bound_agent_id,
        bound_machine_id=bound_machine_id,
    )
    timeout = min(max(float(job.timeout_seconds), 1.0), 30.0)
    max_bytes = min(max(int(job.max_response_bytes), 1024), 2 * 1024 * 1024)
    opener = urllib.request.build_opener(_NoRedirect())
    req = urllib.request.Request(target_url, method=job.method.upper())

    started = time.perf_counter()
    try:
        with opener.open(req, timeout=timeout) as resp:
            raw = resp.read(max_bytes + 1)
            if len(raw) > max_bytes:
                return {
                    "ok": False,
                    "status": resp.status,
                    "elapsedMs": round((time.perf_counter() - started) * 1000.0, 2),
                    "error": f"Response exceeded {max_bytes} byte limit",
                }
            text = raw.decode("utf-8", errors="replace")
            parsed_json: Any = None
            try:
                parsed_json = json.loads(text)
            except ValueError:
                parsed_json = None
            return {
                "ok": 200 <= resp.status < 400,
                "status": resp.status,
                "elapsedMs": round((time.perf_counter() - started) * 1000.0, 2),
                "headers": sanitize_response_headers(dict(resp.headers.items())),
                "bodyText": text,
                "bodyJson": parsed_json,
                "unencrypted": target_url.startswith("http://"),
            }
    except urllib.error.HTTPError as err:
        return {
            "ok": False,
            "status": err.code,
            "elapsedMs": round((time.perf_counter() - started) * 1000.0, 2),
            "headers": sanitize_response_headers(dict(err.headers.items()) if err.headers else {}),
            "error": f"HTTP {err.code}",
        }
    except urllib.error.URLError as err:
        return {
            "ok": False,
            "status": 0,
            "elapsedMs": round((time.perf_counter() - started) * 1000.0, 2),
            "error": f"Connection error: {err.reason}",
        }
