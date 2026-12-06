from __future__ import annotations

import random
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
import requests


class FirestoreApiError(RuntimeError):
    def __init__(self, status_code: int, category: str, message: str) -> None:
        super().__init__(f"Firestore {category} ({status_code}): {message}")
        self.status_code = status_code
        self.category = category


def _to_firestore_value(val: Any) -> Dict[str, Any]:
    if val is None:
        return {"nullValue": None}
    if isinstance(val, bool):
        return {"booleanValue": val}
    if isinstance(val, int):
        return {"integerValue": str(val)}
    if isinstance(val, float):
        return {"doubleValue": val}
    if isinstance(val, str):
        return {"stringValue": val}
    if isinstance(val, list):
        return {"arrayValue": {"values": [_to_firestore_value(v) for v in val]}}
    if isinstance(val, dict):
        return {"mapValue": {"fields": {k: _to_firestore_value(v) for k, v in val.items()}}}
    return {"stringValue": str(val)}


def _from_firestore_value(val: Dict[str, Any]) -> Any:
    if "nullValue" in val:
        return None
    if "booleanValue" in val:
        return val["booleanValue"]
    if "integerValue" in val:
        return int(val["integerValue"])
    if "doubleValue" in val:
        return float(val["doubleValue"])
    if "stringValue" in val:
        return val["stringValue"]
    if "timestampValue" in val:
        return val["timestampValue"]
    if "arrayValue" in val:
        return [_from_firestore_value(v) for v in val["arrayValue"].get("values", [])]
    if "mapValue" in val:
        return {
            k: _from_firestore_value(v)
            for k, v in val["mapValue"].get("fields", {}).items()
        }
    return None


def encode_fields(payload: Dict[str, Any]) -> Dict[str, Any]:
    return {k: _to_firestore_value(v) for k, v in payload.items()}


def decode_document(doc: Dict[str, Any]) -> Dict[str, Any]:
    fields = doc.get("fields", {})
    out = {k: _from_firestore_value(v) for k, v in fields.items()}
    name = doc.get("name", "")
    if name:
        out["id"] = name.rsplit("/", 1)[-1]
    if "updateTime" in doc:
        out["updateTime"] = doc["updateTime"]
    return out


def _classify_http_error(status_code: int) -> tuple[str, bool]:
    if status_code == 401:
        return ("unauthenticated", False)
    if status_code == 403:
        return ("permission_denied", False)
    if status_code == 404:
        return ("not_found", False)
    if status_code == 400:
        return ("invalid_argument", False)
    if status_code == 429:
        return ("quota_exceeded", True)
    if status_code >= 500:
        return ("server_unavailable", True)
    return ("http_error", False)


class FirestoreRestClient:
    """Firestore REST API client with explicit updateMask, error classification, and bounded retries."""

    def __init__(self, project_id: str, id_token: str = "", max_retries: int = 2) -> None:
        self.project_id = project_id
        self.id_token = id_token
        self.max_retries = max_retries
        self.session = requests.Session()
        self.base_url = (
            f"https://firestore.googleapis.com/v1/projects/{project_id}/databases/(default)/documents"
        )

    def _headers(self) -> Dict[str, str]:
        return {"Authorization": f"Bearer {self.id_token}", "Content-Type": "application/json"}

    def _request(
        self,
        method: str,
        url: str,
        *,
        params: Optional[List[tuple[str, str]]] = None,
        json_body: Optional[Dict[str, Any]] = None,
    ) -> requests.Response:
        last_exc: Exception | None = None
        for attempt in range(self.max_retries + 1):
            try:
                resp = self.session.request(
                    method,
                    url,
                    headers=self._headers(),
                    params=params,
                    json=json_body,
                    timeout=15,
                )
                if resp.ok:
                    return resp
                category, retryable = _classify_http_error(resp.status_code)
                err = FirestoreApiError(resp.status_code, category, resp.reason or category)
                if not retryable or attempt >= self.max_retries:
                    raise err
                last_exc = err
            except requests.RequestException as exc:
                last_exc = exc
                if attempt >= self.max_retries:
                    raise
            time.sleep((2 ** attempt) * 0.2 + random.uniform(0, 0.1))
        raise last_exc  # pragma: no cover

    def get_document(self, doc_path: str) -> Dict[str, Any]:
        resp = self._request("GET", f"{self.base_url}/{doc_path}")
        return decode_document(resp.json())

    def patch_document(
        self,
        doc_path: str,
        payload: Dict[str, Any],
        update_mask_fields: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        fields = update_mask_fields if update_mask_fields is not None else list(payload.keys())
        params = [("updateMask.fieldPaths", f) for f in fields]
        resp = self._request(
            "PATCH",
            f"{self.base_url}/{doc_path}",
            params=params,
            json_body={"fields": encode_fields(payload)},
        )
        return decode_document(resp.json())

    def set_document(self, doc_path: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self.patch_document(doc_path, payload, update_mask_fields=list(payload.keys()))

    def send_heartbeat(self, org_id: str, agent_id: str, os_info: Dict[str, Any]) -> None:
        now = datetime.now(timezone.utc).isoformat()
        heartbeat_fields = {
            "lastHeartbeat": now,
            "hostname": os_info.get("hostname", ""),
            "os": os_info.get("os", ""),
            "osVersion": os_info.get("osVersion", ""),
            "agentVersion": os_info.get("agentVersion", ""),
            "uptimeSeconds": os_info.get("uptimeSeconds", 0),
        }
        self.patch_document(
            f"organizations/{org_id}/agents/{agent_id}",
            heartbeat_fields,
            update_mask_fields=list(heartbeat_fields.keys()),
        )

    def upload_metric(self, org_id: str, record_id: str, payload: Dict[str, Any]) -> None:
        self.patch_document(
            f"organizations/{org_id}/metrics/{record_id}",
            payload,
            update_mask_fields=list(payload.keys()),
        )

    def poll_approved_commands(self, org_id: str, agent_id: str) -> List[Dict[str, Any]]:
        query_url = f"https://firestore.googleapis.com/v1/projects/{self.project_id}/databases/(default)/documents/organizations/{org_id}:runQuery"
        now_iso = datetime.now(timezone.utc).isoformat()
        structured_query = {
            "structuredQuery": {
                "from": [{"collectionId": "remote_commands"}],
                "where": {
                    "compositeFilter": {
                        "op": "AND",
                        "filters": [
                            {
                                "fieldFilter": {
                                    "field": {"fieldPath": "agentId"},
                                    "op": "EQUAL",
                                    "value": {"stringValue": agent_id},
                                }
                            },
                            {
                                "fieldFilter": {
                                    "field": {"fieldPath": "status"},
                                    "op": "EQUAL",
                                    "value": {"stringValue": "approved"},
                                }
                            },
                            {
                                "fieldFilter": {
                                    "field": {"fieldPath": "expiresAt"},
                                    "op": "GREATER_THAN",
                                    "value": {"stringValue": now_iso},
                                }
                            },
                        ],
                    }
                },
                "orderBy": [{"field": {"fieldPath": "expiresAt"}, "direction": "ASCENDING"}],
                "limit": 10,
            }
        }
        resp = self._request("POST", query_url, json_body=structured_query)
        results: List[Dict[str, Any]] = []
        for item in resp.json():
            if "document" in item:
                results.append(decode_document(item["document"]))
        return results
