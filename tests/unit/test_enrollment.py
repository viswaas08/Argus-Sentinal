from datetime import datetime, timedelta, timezone
import pytest

from argus_agent.authentication.enrollment import EnrollmentError, validate_enrollment_record
from argus_agent.authentication.firebase_auth import FirebaseAuthClient


def test_enrollment_validation_accepts_valid_pending_token():
    raw = "SNT1.secret123"
    rec = {
        "status": "pending",
        "expiresAt": (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat(),
        "tokenHash": FirebaseAuthClient.hash_enrollment_token(raw),
    }
    validate_enrollment_record(rec, raw)


def test_enrollment_validation_rejects_expired_claimed_and_wrong_token():
    raw = "SNT1.secret123"
    token_hash = FirebaseAuthClient.hash_enrollment_token(raw)
    future = (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat()
    past = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()

    with pytest.raises(EnrollmentError, match="expired"):
        validate_enrollment_record({"status": "pending", "expiresAt": past, "tokenHash": token_hash}, raw)

    with pytest.raises(EnrollmentError, match="not pending"):
        validate_enrollment_record({"status": "claimed", "expiresAt": future, "tokenHash": token_hash}, raw)

    with pytest.raises(EnrollmentError, match="Invalid"):
        validate_enrollment_record({"status": "pending", "expiresAt": future, "tokenHash": token_hash}, "SNT1.wrong")
