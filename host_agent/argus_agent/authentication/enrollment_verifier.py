from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict

from argus_agent.authentication.firebase_auth import FirebaseAuthClient


class TrustedEnrollmentVerifier:
    """
    Separately deployable trusted enrollment verifier (requires Firebase Admin SDK / Blaze or
    an authorized always-on backend). Validates token hash, expiry, status, org, agent, and
    atomically binds the machine UID via a Firestore transaction.
    """

    @staticmethod
    def verify_and_prepare_claim(
        enrollment_doc: Dict[str, Any],
        agent_doc: Dict[str, Any],
        raw_token: str,
        agent_uid: str,
        org_id: str,
        agent_id: str,
        now: datetime | None = None,
    ) -> Dict[str, Any]:
        if enrollment_doc.get("orgId") != org_id or enrollment_doc.get("agentId") != agent_id:
            raise ValueError("Enrollment organization or agent mismatch")

        if enrollment_doc.get("status") != "pending":
            raise ValueError(f"Enrollment is not pending (status={enrollment_doc.get('status')})")

        if agent_doc.get("status") == "revoked":
            raise ValueError("Agent is revoked")

        expires_raw = enrollment_doc.get("expiresAt")
        if not expires_raw:
            raise ValueError("Enrollment missing expiresAt")

        current_time = now or datetime.now(timezone.utc)
        expires_at = datetime.fromisoformat(str(expires_raw).replace("Z", "+00:00"))
        if expires_at <= current_time:
            raise ValueError("Enrollment token has expired")

        supplied_hash = FirebaseAuthClient.hash_enrollment_token(raw_token)
        if supplied_hash != enrollment_doc.get("tokenHash"):
            raise ValueError("Invalid enrollment token")

        now_iso = current_time.isoformat()
        return {
            "enrollmentUpdate": {
                "status": "claimed",
                "claimedByUid": agent_uid,
                "claimedAt": now_iso,
            },
            "agentUpdate": {
                "boundUid": agent_uid,
                "status": "active",
                "enrolledAt": now_iso,
            },
        }
