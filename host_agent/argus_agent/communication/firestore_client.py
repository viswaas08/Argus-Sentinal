from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List
import requests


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
    return out


class FirestoreRestClient:
    """Firestore REST API client for Host Agent telemetry, heartbeats, and commands."""

    def __init__(self, project_id: str, id_token: str = "") -> None:
        self.project_id = project_id
        self.id_token = id_token
        self.base_url = (
            f"https://firestore.googleapis.com/v1/projects/{project_id}/databases/(default)/documents"
        )

    def _headers(self) -> Dict[str, str]:
        return {"Authorization": f"Bearer {self.id_token}", "Content-Type": "application/json"}

    def get_document(self, doc_path: str) -> Dict[str, Any]:
        resp = requests.get(f"{self.base_url}/{doc_path}", headers=self._headers(), timeout=15)
        resp.raise_for_status()
        return decode_document(resp.json())

    def set_document(self, doc_path: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        resp = requests.patch(
            f"{self.base_url}/{doc_path}",
            headers=self._headers(),
            json={"fields": encode_fields(payload)},
            timeout=15,
        )
        resp.raise_for_status()
        return decode_document(resp.json())

    def send_heartbeat(self, org_id: str, agent_id: str, os_info: Dict[str, Any]) -> None:
        now = datetime.now(timezone.utc).isoformat()
        self.set_document(
            f"organizations/{org_id}/agents/{agent_id}",
            {
                "lastHeartbeat": now,
                "hostname": os_info.get("hostname", ""),
                "os": os_info.get("os", ""),
                "osVersion": os_info.get("osVersion", ""),
                "agentVersion": os_info.get("agentVersion", ""),
                "uptimeSeconds": os_info.get("uptimeSeconds", 0),
            },
        )

    def upload_metric(self, org_id: str, record_id: str, payload: Dict[str, Any]) -> None:
        self.set_document(f"organizations/{org_id}/metrics/{record_id}", payload)

    def poll_approved_commands(self, org_id: str, agent_id: str) -> List[Dict[str, Any]]:
        query_url = f"https://firestore.googleapis.com/v1/projects/{self.project_id}/databases/(default)/documents/organizations/{org_id}:runQuery"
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
                        ],
                    }
                },
                "limit": 10,
            }
        }
        resp = requests.post(query_url, headers=self._headers(), json=structured_query, timeout=15)
        resp.raise_for_status()
        results: List[Dict[str, Any]] = []
        for item in resp.json():
            if "document" in item:
                results.append(decode_document(item["document"]))
        return results
