from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict
import requests

from argus_agent.authentication.firebase_auth import FirebaseAuthClient
from argus_agent.collectors.system_collector import SystemCollector
from argus_agent.communication.firestore_client import FirestoreRestClient, encode_fields
from argus_agent.security.credentials import CredentialStore


class EnrollmentError(RuntimeError):
    """Raised when agent enrollment validation or atomic claim fails."""


def validate_enrollment_record(
    enrollment: Dict[str, Any],
    supplied_token: str,
    now: datetime | None = None,
) -> None:
    if enrollment.get("status") != "pending":
        raise EnrollmentError(f"Enrollment is not pending (status={enrollment.get('status')})")

    expires_raw = enrollment.get("expiresAt")
    if not expires_raw:
        raise EnrollmentError("Enrollment missing expiresAt")

    current_time = now or datetime.now(timezone.utc)
    expires_at = datetime.fromisoformat(str(expires_raw).replace("Z", "+00:00"))
    if expires_at <= current_time:
        raise EnrollmentError("Enrollment token has expired")

    expected_hash = enrollment.get("tokenHash")
    supplied_hash = FirebaseAuthClient.hash_enrollment_token(supplied_token)
    if not expected_hash or supplied_hash != expected_hash:
        raise EnrollmentError("Invalid enrollment token")


_ALLOWED_ENROLLMENT_FIELDS = (
    "enrollmentId",
    "orgId",
    "agentId",
    "tokenHash",
    "createdAt",
    "expiresAt",
    "createdByUid",
)


def build_claimed_enrollment_payload(
    enrollment: Dict[str, Any],
    claimed_by_uid: str,
    claimed_at: str,
) -> Dict[str, Any]:
    """Construct canonical allowlisted enrollment claim payload without Firestore SDK metadata."""
    payload: Dict[str, Any] = {
        k: enrollment[k] for k in _ALLOWED_ENROLLMENT_FIELDS if k in enrollment and enrollment[k] is not None
    }
    payload["status"] = "claimed"
    payload["claimedByUid"] = claimed_by_uid
    payload["claimedAt"] = claimed_at
    return payload


def claim_enrollment(
    project_id: str,
    api_key: str,
    org_id: str,
    enrollment_id: str,
    raw_token: str,
    cred_store: CredentialStore,
) -> Dict[str, Any]:
    auth_client = FirebaseAuthClient(api_key)
    auth_session = auth_client.sign_in_anonymously()
    uid = auth_session["uid"]
    id_token = auth_session["idToken"]

    fs = FirestoreRestClient(project_id, id_token)
    enrollment_path = f"organizations/{org_id}/enrollments/{enrollment_id}"
    enrollment = fs.get_document(enrollment_path)
    validate_enrollment_record(enrollment, raw_token)

    agent_id = str(enrollment["agentId"])
    now_iso = datetime.now(timezone.utc).isoformat()

    # Atomic Firestore commit with update precondition on enrollment + agent binding
    commit_url = f"https://firestore.googleapis.com/v1/projects/{project_id}/databases/(default)/documents:commit"
    doc_prefix = f"projects/{project_id}/databases/(default)/documents"
    update_time = enrollment.get("updateTime")
    precondition = {"updateTime": update_time} if update_time else {"exists": True}

    claimed_payload = build_claimed_enrollment_payload(enrollment, uid, now_iso)
    writes = [
        {
            "update": {
                "name": f"{doc_prefix}/{enrollment_path}",
                "fields": encode_fields(claimed_payload),
            },
            "currentDocument": precondition,
        },
        {
            "update": {
                "name": f"{doc_prefix}/organizations/{org_id}/agents/{agent_id}",
                "fields": encode_fields(
                    {
                        "orgId": org_id,
                        "agentId": agent_id,
                        "boundUid": uid,
                        "status": "active",
                        "enrolledAt": now_iso,
                        "enrollmentId": enrollment_id,
                    }
                ),
            },
            "updateMask": {"fieldPaths": ["boundUid", "status", "enrolledAt", "enrollmentId"]},
        },
    ]

    resp = requests.post(
        commit_url,
        headers={"Authorization": f"Bearer {id_token}", "Content-Type": "application/json"},
        json={"writes": writes},
        timeout=15,
    )
    if not resp.ok:
        raise EnrollmentError(f"Atomic enrollment claim failed: {resp.status_code} {resp.text}")

    creds = {
        "uid": uid,
        "orgId": org_id,
        "agentId": agent_id,
        "idToken": id_token,
        "refreshToken": auth_session["refreshToken"],
    }
    cred_store.save(creds)

    # Send initial heartbeat immediately
    collector = SystemCollector()
    fs.send_heartbeat(org_id, agent_id, collector.collect_os_info())
    return creds
