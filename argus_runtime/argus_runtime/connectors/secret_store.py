"""Protected local SecretStore abstraction for Argus Runtime.

Secrets are never written to Firestore or browser-visible documents.
Firestore holds only non-secret `secretRef` metadata.
"""

from __future__ import annotations

import base64
import json
import os
import platform
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Optional


@dataclass(frozen=True)
class SecretMetadata:
    secret_ref: str
    provider: str
    credential_type: str
    created_at: int
    rotated_at: int
    expires_at: Optional[int] = None


class SecretStore(ABC):
    """Abstract interface for retrieving and rotating third-party credentials."""

    @abstractmethod
    def get_secret(self, secret_ref: str) -> Dict[str, str]:
        """Return secret header/token material for ``secret_ref``."""

    @abstractmethod
    def set_secret(
        self,
        secret_ref: str,
        payload: Dict[str, str],
        *,
        provider: str,
        credential_type: str,
    ) -> SecretMetadata:
        """Persist secret material locally and return non-secret metadata."""

    @abstractmethod
    def delete_secret(self, secret_ref: str) -> bool:
        """Remove local secret material on disconnection/revocation."""


def _dpapi_protect(raw: bytes) -> bytes:
    if platform.system() != "Windows":
        return raw
    import ctypes
    from ctypes import wintypes

    class DATA_BLOB(ctypes.Structure):
        _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

    crypt32 = ctypes.windll.crypt32  # type: ignore[attr-defined]
    kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
    in_blob = DATA_BLOB(len(raw), ctypes.create_string_buffer(raw, len(raw)))
    out_blob = DATA_BLOB()
    if not crypt32.CryptProtectData(ctypes.byref(in_blob), None, None, None, None, 0, ctypes.byref(out_blob)):
        raise OSError("DPAPI CryptProtectData failed")
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        kernel32.LocalFree(out_blob.pbData)


def _dpapi_unprotect(cipher: bytes) -> bytes:
    if platform.system() != "Windows":
        return cipher
    import ctypes
    from ctypes import wintypes

    class DATA_BLOB(ctypes.Structure):
        _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

    crypt32 = ctypes.windll.crypt32  # type: ignore[attr-defined]
    kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
    in_blob = DATA_BLOB(len(cipher), ctypes.create_string_buffer(cipher, len(cipher)))
    out_blob = DATA_BLOB()
    if not crypt32.CryptUnprotectData(ctypes.byref(in_blob), None, None, None, None, 0, ctypes.byref(out_blob)):
        raise OSError("DPAPI CryptUnprotectData failed")
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        kernel32.LocalFree(out_blob.pbData)


class LocalSecretStore(SecretStore):
    """Local-only secret store backed by DPAPI (Windows) / restricted file permissions (Linux) and env refs."""

    def __init__(self, store_dir: Path) -> None:
        self._dir = store_dir.resolve()
        self._dir.mkdir(parents=True, exist_ok=True)

    def _path_for_ref(self, secret_ref: str) -> Path:
        safe = "".join(ch if ch.isalnum() or ch in {"-", "_"} else "_" for ch in secret_ref.strip())
        if not safe:
            raise ValueError("secret_ref is required")
        return self._dir / f"{safe}.sec"

    def get_secret(self, secret_ref: str) -> Dict[str, str]:
        ref = (secret_ref or "").strip()
        if not ref:
            return {}
        if ref.startswith("env:"):
            env_name = ref[4:].strip()
            val = os.environ.get(env_name)
            if not val:
                raise ValueError(f"Environment secret '{env_name}' is not set on this runtime")
            return {"token": val}
        path = self._path_for_ref(ref)
        if not path.is_file():
            raise ValueError(f"Secret reference '{ref}' not found in local SecretStore")
        envelope = json.loads(path.read_text(encoding="utf-8"))
        cipher = base64.b64decode(envelope["blob"].encode("ascii"))
        plain = _dpapi_unprotect(cipher)
        data = json.loads(plain.decode("utf-8"))
        return {str(k): str(v) for k, v in data.items()}

    def set_secret(
        self,
        secret_ref: str,
        payload: Dict[str, str],
        *,
        provider: str,
        credential_type: str,
    ) -> SecretMetadata:
        now = int(time.time())
        path = self._path_for_ref(secret_ref)
        raw = json.dumps(payload).encode("utf-8")
        protected = _dpapi_protect(raw)
        envelope: Dict[str, Any] = {
            "secretRef": secret_ref,
            "provider": provider,
            "credentialType": credential_type,
            "dpapi": platform.system() == "Windows",
            "blob": base64.b64encode(protected).decode("ascii"),
            "rotatedAt": now,
        }
        path.write_text(json.dumps(envelope), encoding="utf-8")
        if platform.system() != "Windows":
            os.chmod(path, 0o600)
        return SecretMetadata(
            secret_ref=secret_ref,
            provider=provider,
            credential_type=credential_type,
            created_at=now,
            rotated_at=now,
        )

    def delete_secret(self, secret_ref: str) -> bool:
        path = self._path_for_ref(secret_ref)
        if path.is_file():
            path.unlink()
            return True
        return False
