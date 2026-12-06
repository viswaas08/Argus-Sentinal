"""Reusable generic REST connector engine with lifecycle, pagination, retries, and normalization."""

from __future__ import annotations

import random
import re
import time
import urllib.parse
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Literal, Optional

LifecycleState = Literal[
    "draft",
    "authorization_pending",
    "connected_unverified",
    "testing",
    "active",
    "degraded",
    "reauthorization_required",
    "disabled",
    "revoked",
    "error",
]

PaginationMode = Literal["none", "page", "offset", "cursor", "link"]

ALLOWED_LIFECYCLE_TRANSITIONS: Dict[str, set[str]] = {
    "draft": {"authorization_pending", "testing", "disabled", "revoked"},
    "authorization_pending": {"connected_unverified", "testing", "error", "revoked"},
    "connected_unverified": {"testing", "active", "error", "disabled", "revoked"},
    "testing": {"active", "degraded", "reauthorization_required", "error", "disabled"},
    "active": {"testing", "degraded", "reauthorization_required", "disabled", "revoked", "error"},
    "degraded": {"testing", "active", "reauthorization_required", "error", "disabled", "revoked"},
    "reauthorization_required": {"authorization_pending", "testing", "revoked", "disabled"},
    "disabled": {"testing", "active", "revoked"},
    "error": {"testing", "authorization_pending", "disabled", "revoked"},
    "revoked": set(),
}


def transition_lifecycle(current: LifecycleState, target: LifecycleState) -> LifecycleState:
    """Validate and return the next lifecycle state."""
    if current == target:
        return target
    allowed = ALLOWED_LIFECYCLE_TRANSITIONS.get(current, set())
    if target not in allowed:
        raise ValueError(f"Invalid lifecycle transition from '{current}' to '{target}'")
    return target


@dataclass
class PaginationConfig:
    mode: PaginationMode = "none"
    page_param: str = "page"
    size_param: str = "per_page"
    offset_param: str = "offset"
    cursor_param: str = "cursor"
    cursor_field: str = "next_cursor"
    page_size: int = 50
    max_pages: int = 10


@dataclass
class RestEndpointSpec:
    endpoint_id: str
    method: str = "GET"
    relative_path: str = "/api/health"
    is_write: bool = False
    timeout_seconds: float = 15.0
    max_retries: int = 3
    pagination: PaginationConfig = field(default_factory=PaginationConfig)


def _extract_next_link(link_header: str) -> Optional[str]:
    for part in (link_header or "").split(","):
        if 'rel="next"' in part or "rel='next'" in part:
            match = re.search(r"<([^>]+)>", part)
            if match:
                return match.group(1)
    return None


def _read_dot_path(payload: Any, dot_path: str) -> Any:
    cur = payload
    for segment in (dot_path or "").split("."):
        seg = segment.strip()
        if not seg:
            continue
        if not isinstance(cur, dict) or seg not in cur:
            return None
        cur = cur[seg]
    return cur


def _append_query_params(url: str, params: Dict[str, Any]) -> str:
    parsed = urllib.parse.urlparse(url)
    query = dict(urllib.parse.parse_qsl(parsed.query, keep_blank_values=True))
    for k, v in params.items():
        if v is not None:
            query[k] = str(v)
    new_query = urllib.parse.urlencode(query)
    return urllib.parse.urlunparse(parsed._replace(query=new_query))


def execute_paginated_rest_call(
    base_url: str,
    endpoint: RestEndpointSpec,
    transport: Callable[[str, str, float], Dict[str, Any]],
    *,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> Dict[str, Any]:
    """Execute a REST endpoint with bounded retries, 429 Retry-After, and pagination."""
    method = endpoint.method.upper()
    if endpoint.is_write and method != "GET":
        # Non-idempotent writes must never auto-retry
        max_retries = 0
    else:
        max_retries = max(0, min(endpoint.max_retries, 5))

    current_url = f"{base_url.rstrip('/')}/{endpoint.relative_path.lstrip('/')}"
    pages: List[Dict[str, Any]] = []
    seen_cursors: set[str] = set()
    page_num = 1
    offset = 0

    for _ in range(max(1, endpoint.pagination.max_pages)):
        page_url = current_url
        if endpoint.pagination.mode == "page":
            page_url = _append_query_params(
                current_url,
                {
                    endpoint.pagination.page_param: page_num,
                    endpoint.pagination.size_param: endpoint.pagination.page_size,
                },
            )
        elif endpoint.pagination.mode == "offset":
            page_url = _append_query_params(
                current_url,
                {
                    endpoint.pagination.offset_param: offset,
                    endpoint.pagination.size_param: endpoint.pagination.page_size,
                },
            )

        resp: Optional[Dict[str, Any]] = None
        for attempt in range(max_retries + 1):
            resp = transport(method, page_url, endpoint.timeout_seconds)
            status = int(resp.get("status", 0))
            if status == 429 or status >= 500:
                if attempt < max_retries:
                    headers = {k.lower(): str(v) for k, v in (resp.get("headers") or {}).items()}
                    retry_after = headers.get("retry-after")
                    if retry_after and retry_after.isdigit():
                        delay = min(float(retry_after), 30.0)
                    else:
                        delay = min(0.5 * (2**attempt) + random.uniform(0, 0.2), 10.0)
                    sleep_fn(delay)
                    continue
            break

        assert resp is not None
        pages.append(resp)
        if not resp.get("ok"):
            break

        mode = endpoint.pagination.mode
        if mode == "none":
            break
        body_json = resp.get("bodyJson")
        if mode == "page":
            if not isinstance(body_json, list) or len(body_json) < endpoint.pagination.page_size:
                break
            page_num += 1
        elif mode == "offset":
            if not isinstance(body_json, list) or len(body_json) < endpoint.pagination.page_size:
                break
            offset += len(body_json)
        elif mode == "cursor":
            next_cursor = _read_dot_path(body_json, endpoint.pagination.cursor_field)
            if not next_cursor or str(next_cursor) in seen_cursors:
                break
            seen_cursors.add(str(next_cursor))
            current_url = _append_query_params(
                f"{base_url.rstrip('/')}/{endpoint.relative_path.lstrip('/')}",
                {endpoint.pagination.cursor_param: str(next_cursor)},
            )
        elif mode == "link":
            headers = {k.lower(): str(v) for k, v in (resp.get("headers") or {}).items()}
            next_url = _extract_next_link(headers.get("link", ""))
            if not next_url or next_url in seen_cursors:
                break
            seen_cursors.add(next_url)
            current_url = next_url

    last = pages[-1]
    return {
        "ok": bool(last.get("ok")),
        "status": int(last.get("status", 0)),
        "pageCount": len(pages),
        "pages": pages,
        "lastCursor": next(iter(seen_cursors), None) if seen_cursors else None,
    }


def normalize_integration_event(
    *,
    org_id: str,
    integration_id: str,
    provider_id: str,
    endpoint_id: str,
    response_payload: Dict[str, Any],
    is_simulated: bool = False,
) -> Dict[str, Any]:
    """Normalize a verified connector HTTP response into Argus canonical integrationEvents schema."""
    status_code = int(response_payload.get("status", 0))
    ok = bool(response_payload.get("ok"))
    return {
        "orgId": org_id,
        "integrationId": integration_id,
        "providerId": provider_id,
        "resource": endpoint_id,
        "eventType": "connector_poll",
        "ok": ok,
        "httpStatus": status_code,
        "latencyMs": float(response_payload.get("elapsedMs", 0.0)),
        "simulated": is_simulated,
        "severity": "info" if ok else "warning",
        "redacted": True,
        "schemaVersion": "1.0.0",
        "ingestedAt": int(time.time()),
    }
