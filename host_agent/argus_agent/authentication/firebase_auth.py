from __future__ import annotations

import hashlib
from typing import Any, Dict
import requests


class FirebaseAuthClient:
    """Firebase Authentication REST API client for restricted machine identity."""

    IDENTITY_TOOLKIT_URL = "https://identitytoolkit.googleapis.com/v1"
    SECURE_TOKEN_URL = "https://securetoken.googleapis.com/v1/token"

    def __init__(self, api_key: str) -> None:
        self.api_key = api_key

    def sign_in_anonymously(self) -> Dict[str, Any]:
        resp = requests.post(
            f"{self.IDENTITY_TOOLKIT_URL}/accounts:signUp?key={self.api_key}",
            json={"returnSecureToken": True},
            timeout=15,
        )
        resp.raise_for_status()
        data = resp.json()
        return {
            "uid": data["localId"],
            "idToken": data["idToken"],
            "refreshToken": data["refreshToken"],
            "expiresIn": int(data.get("expiresIn", 3600)),
        }

    def refresh_id_token(self, refresh_token: str) -> Dict[str, Any]:
        resp = requests.post(
            f"{self.SECURE_TOKEN_URL}?key={self.api_key}",
            data={"grant_type": "refresh_token", "refresh_token": refresh_token},
            timeout=15,
        )
        resp.raise_for_status()
        data = resp.json()
        return {
            "uid": data["user_id"],
            "idToken": data["id_token"],
            "refreshToken": data["refresh_token"],
            "expiresIn": int(data.get("expires_in", 3600)),
        }

    @staticmethod
    def hash_enrollment_token(raw_token: str) -> str:
        return hashlib.sha256(raw_token.strip().encode("utf-8")).hexdigest()
