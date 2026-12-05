from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Any, Protocol


class AuthenticationError(PermissionError):
    """Raised when human Firebase ID token or service OIDC token verification fails."""


@dataclass(frozen=True)
class VerifiedHumanPrincipal:
    uid: str
    email: str = ""
    platform_admin: bool = False


@dataclass(frozen=True)
class VerifiedServicePrincipal:
    subject: str
    email: str = ""
    audience: str = ""


class TokenVerifier(Protocol):
    def verify_human_token(self, id_token: str) -> VerifiedHumanPrincipal:
        ...

    def verify_service_oidc_token(self, bearer_token: str, expected_audience: str = "") -> VerifiedServicePrincipal:
        ...


class FirebaseAdminTokenVerifier:
    """Cryptographic Firebase ID token & Google OIDC service-token verifier."""

    def __init__(self, project_id: str | None = None, allowed_service_emails: set[str] | None = None) -> None:
        self.project_id = project_id or os.environ.get("FIREBASE_PROJECT_ID", "")
        raw_emails = os.environ.get("ARGUS_TRIGGER_SERVICE_ACCOUNT", "")
        self.allowed_service_emails = allowed_service_emails or {
            e.strip().lower() for e in raw_emails.split(",") if e.strip()
        }

    def verify_human_token(self, id_token: str) -> VerifiedHumanPrincipal:
        if not id_token or len(id_token.strip()) < 20:
            raise AuthenticationError("Malformed or missing Firebase ID token")
        try:
            import firebase_admin
            from firebase_admin import auth as fb_auth
        except ImportError as exc:
            raise AuthenticationError("firebase-admin SDK is required for cryptographic ID token verification") from exc

        if not firebase_admin._apps:
            firebase_admin.initialize_app()

        try:
            decoded: dict[str, Any] = fb_auth.verify_id_token(id_token, check_revoked=True)
        except Exception as exc:
            raise AuthenticationError(f"Invalid or expired Firebase ID token: {exc}") from exc

        uid = str(decoded.get("uid") or decoded.get("sub") or "")
        if not uid:
            raise AuthenticationError("Verified token missing uid")
        if self.project_id and decoded.get("aud") and str(decoded["aud"]) != self.project_id:
            raise AuthenticationError("Token audience does not match configured Firebase project")

        return VerifiedHumanPrincipal(
            uid=uid,
            email=str(decoded.get("email", "")),
            platform_admin=bool(decoded.get("platformAdmin", False)),
        )

    def verify_service_oidc_token(self, bearer_token: str, expected_audience: str = "") -> VerifiedServicePrincipal:
        if not bearer_token or len(bearer_token.strip()) < 20:
            raise AuthenticationError("Missing service-to-service OIDC bearer token")
        try:
            from google.auth.transport import requests as google_requests
            from google.oauth2 import id_token as google_id_token
        except ImportError as exc:
            raise AuthenticationError("google-auth is required for OIDC service token verification") from exc

        aud = expected_audience or os.environ.get("ARGUS_WORKER_AUDIENCE", "") or None
        try:
            claims = google_id_token.verify_oauth2_token(
                bearer_token,
                google_requests.Request(),
                audience=aud,
            )
        except Exception as exc:
            raise AuthenticationError(f"Invalid service OIDC token: {exc}") from exc

        email = str(claims.get("email", "")).lower()
        if self.allowed_service_emails and email not in self.allowed_service_emails:
            raise AuthenticationError("Service account email is not authorized for worker ingress")
        if not claims.get("email_verified", False) and self.allowed_service_emails:
            raise AuthenticationError("Service OIDC token email is not verified")

        return VerifiedServicePrincipal(
            subject=str(claims.get("sub", "")),
            email=email,
            audience=str(claims.get("aud", "")),
        )
