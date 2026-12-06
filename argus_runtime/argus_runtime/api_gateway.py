"""Trusted local-runtime API Gateway with SSRF protection and credential references."""

from __future__ import annotations

import ipaddress
import json
import os
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

SENSITIVE_HEADER_NAMES: Set[str] = {
    "authorization",
    "proxy-authorization",
    "cookie",
    "set-cookie",
    "x-api-key",
    "x-auth-token",
    "x-amz-security-token",
}

ALLOWED_METHODS: Set[str] = {"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"}
DEFAULT_TIMEOUT_SECONDS = 15.0
MAX_TIMEOUT_SECONDS = 30.0
DEFAULT_MAX_RESPONSE_BYTES = 1024 * 1024  # 1 MiB


class SSRFBlockedError(ValueError):
    """Raised when an outbound target violates SSRF or domain policy."""


class GatewayRequestError(RuntimeError):
    """Raised when an upstream gateway request fails safely."""


class CredentialVault:
    """Resolves credential references without exposing raw secrets in Firestore or responses."""

    def __init__(self, static_refs: Optional[Dict[str, Dict[str, str]]] = None) -> None:
        self._static_refs = dict(static_refs or {})

    def resolve(self, credential_ref: str) -> Dict[str, str]:
        """Resolve a non-secret credential reference (e.g. ``env:MY_API_KEY`` or registered ref)."""
        ref = (credential_ref or "").strip()
        if not ref:
            return {}
        if ref in self._static_refs:
            return dict(self._static_refs[ref])
        if ref.startswith("env:"):
            env_name = ref[4:].strip()
            if not env_name or not env_name.replace("_", "").isalnum():
                raise ValueError("Invalid environment credential reference")
            val = os.environ.get(env_name)
            if not val:
                raise ValueError(f"Credential environment variable '{env_name}' is not configured on this runtime")
            return {"header_name": "Authorization", "header_value": f"Bearer {val}"}
        raise ValueError(f"Unsupported or unconfigured credential reference '{ref}'")


def _is_disallowed_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return (
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    )


def validate_outbound_url(
    url: str,
    allowed_domains: Optional[Iterable[str]] = None,
    *,
    allow_http: bool = False,
    resolve_dns: bool = True,
) -> urllib.parse.ParseResult:
    """Validate scheme, hostname allowlist, ports, and resolved IPs against SSRF."""
    raw = (url or "").strip()
    if not raw:
        raise SSRFBlockedError("Target URL is required")

    parsed = urllib.parse.urlparse(raw)
    scheme = parsed.scheme.lower()
    if scheme not in ({"https", "http"} if allow_http else {"https"}):
        raise SSRFBlockedError(f"Blocked URL scheme '{scheme or 'missing'}'; HTTPS is required")

    if parsed.username or parsed.password:
        raise SSRFBlockedError("Embedded URL credentials are not permitted")

    hostname = (parsed.hostname or "").strip().lower()
    if not hostname:
        raise SSRFBlockedError("Target URL must include a valid hostname")

    if hostname in {"localhost", "localhost.localdomain", "metadata.google.internal"}:
        raise SSRFBlockedError(f"Blocked internal hostname '{hostname}'")

    port = parsed.port or (443 if scheme == "https" else 80)
    if port not in {80, 443, 8080, 8443}:
        raise SSRFBlockedError(f"Blocked non-standard port {port}")

    normalized_allowlist = [d.strip().lower() for d in (allowed_domains or []) if d.strip()]
    if normalized_allowlist:
        matched = any(
            hostname == domain or hostname.endswith(f".{domain}")
            for domain in normalized_allowlist
        )
        if not matched:
            raise SSRFBlockedError(f"Hostname '{hostname}' is outside allowedDomains policy")

    # Direct IP literal check
    try:
        ip_literal = ipaddress.ip_address(hostname)
    except ValueError:
        ip_literal = None

    if ip_literal is not None:
        if _is_disallowed_ip(ip_literal):
            raise SSRFBlockedError(f"Blocked restricted IP address '{hostname}'")
        return parsed

    if resolve_dns:
        try:
            infos = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
        except socket.gaierror as exc:
            raise SSRFBlockedError(f"DNS resolution failed for '{hostname}': {exc}") from exc
        if not infos:
            raise SSRFBlockedError(f"No DNS addresses resolved for '{hostname}'")
        for info in infos:
            addr = info[4][0]
            ip_obj = ipaddress.ip_address(addr.split("%")[0])
            if _is_disallowed_ip(ip_obj):
                raise SSRFBlockedError(
                    f"Hostname '{hostname}' resolved to restricted IP '{ip_obj}'"
                )

    return parsed


def sanitize_headers(headers: Dict[str, str]) -> Dict[str, str]:
    """Redact sensitive headers before returning or logging."""
    cleaned: Dict[str, str] = {}
    for k, v in (headers or {}).items():
        if k.strip().lower() in SENSITIVE_HEADER_NAMES:
            cleaned[k] = "[REDACTED]"
        else:
            cleaned[k] = str(v)
    return cleaned


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        raise SSRFBlockedError(f"Automatic redirect to '{newurl}' blocked by SSRF policy")


@dataclass
class GatewayRequest:
    url: str
    method: str = "GET"
    headers: Dict[str, str] = field(default_factory=dict)
    body: Optional[Any] = None
    allowed_domains: List[str] = field(default_factory=list)
    credential_ref: str = ""
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS
    max_response_bytes: int = DEFAULT_MAX_RESPONSE_BYTES
    allow_http: bool = False


def execute_gateway_request(
    req: GatewayRequest,
    vault: Optional[CredentialVault] = None,
    *,
    resolve_dns: bool = True,
) -> Dict[str, Any]:
    """Execute a validated outbound request through the local trusted runtime."""
    method = (req.method or "GET").strip().upper()
    if method not in ALLOWED_METHODS:
        raise ValueError(f"Unsupported HTTP method '{method}'")

    validate_outbound_url(
        req.url,
        allowed_domains=req.allowed_domains,
        allow_http=req.allow_http,
        resolve_dns=resolve_dns,
    )

    timeout = min(max(float(req.timeout_seconds or DEFAULT_TIMEOUT_SECONDS), 1.0), MAX_TIMEOUT_SECONDS)
    max_bytes = min(max(int(req.max_response_bytes or DEFAULT_MAX_RESPONSE_BYTES), 1024), 5 * 1024 * 1024)

    outbound_headers: Dict[str, str] = {}
    for k, v in (req.headers or {}).items():
        if k.strip().lower() in {"host", "content-length", "connection"}:
            continue
        outbound_headers[str(k)] = str(v)

    if req.credential_ref:
        resolved = (vault or CredentialVault()).resolve(req.credential_ref)
        if "header_name" in resolved and "header_value" in resolved:
            outbound_headers[resolved["header_name"]] = resolved["header_value"]

    data_bytes: Optional[bytes] = None
    if req.body is not None and method in {"POST", "PUT", "PATCH"}:
        if isinstance(req.body, (dict, list)):
            data_bytes = json.dumps(req.body).encode("utf-8")
            outbound_headers.setdefault("Content-Type", "application/json")
        else:
            data_bytes = str(req.body).encode("utf-8")

    opener = urllib.request.build_opener(_NoRedirectHandler())
    http_req = urllib.request.Request(req.url, data=data_bytes, headers=outbound_headers, method=method)

    started = time.perf_counter()
    try:
        with opener.open(http_req, timeout=timeout) as resp:
            raw = resp.read(max_bytes + 1)
            if len(raw) > max_bytes:
                raise GatewayRequestError(f"Response exceeded {max_bytes} byte limit")
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
            text = raw.decode("utf-8", errors="replace")
            parsed_json: Any = None
            try:
                parsed_json = json.loads(text)
            except ValueError:
                parsed_json = None
            return {
                "ok": 200 <= resp.status < 400,
                "status": resp.status,
                "elapsedMs": elapsed_ms,
                "headers": sanitize_headers(dict(resp.headers.items())),
                "bodyText": text,
                "bodyJson": parsed_json,
                "truncated": False,
            }
    except urllib.error.HTTPError as err:
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        raw = err.read(min(max_bytes, 65536))
        return {
            "ok": False,
            "status": err.code,
            "elapsedMs": elapsed_ms,
            "headers": sanitize_headers(dict(err.headers.items()) if err.headers else {}),
            "bodyText": raw.decode("utf-8", errors="replace"),
            "bodyJson": None,
            "error": f"Upstream HTTP {err.code}",
        }
    except SSRFBlockedError:
        raise
    except urllib.error.URLError as err:
        raise GatewayRequestError(f"Upstream connection error: {err.reason}") from err
