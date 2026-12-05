from __future__ import annotations

import base64
import ctypes
import ctypes.wintypes
import json
import os
import platform
from pathlib import Path
from typing import Any, Dict


class DATA_BLOB(ctypes.Structure):
    _fields_ = [
        ("cbData", ctypes.wintypes.DWORD),
        ("pbData", ctypes.POINTER(ctypes.c_char)),
    ]


def _dpapi_protect(raw: bytes) -> bytes:
    crypt32 = ctypes.windll.crypt32  # type: ignore[attr-defined]
    kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
    in_blob = DATA_BLOB(len(raw), ctypes.create_string_buffer(raw, len(raw)))
    out_blob = DATA_BLOB()
    if not crypt32.CryptProtectData(
        ctypes.byref(in_blob), "ArgusAgentCreds", None, None, None, 0, ctypes.byref(out_blob)
    ):
        raise OSError("Windows DPAPI CryptProtectData failed")
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        kernel32.LocalFree(out_blob.pbData)


def _dpapi_unprotect(cipher: bytes) -> bytes:
    crypt32 = ctypes.windll.crypt32  # type: ignore[attr-defined]
    kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
    in_blob = DATA_BLOB(len(cipher), ctypes.create_string_buffer(cipher, len(cipher)))
    out_blob = DATA_BLOB()
    if not crypt32.CryptUnprotectData(
        ctypes.byref(in_blob), None, None, None, None, 0, ctypes.byref(out_blob)
    ):
        raise OSError("Windows DPAPI CryptUnprotectData failed")
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        kernel32.LocalFree(out_blob.pbData)


class CredentialStore:
    """Stores machine identity credentials using Windows DPAPI or restricted Linux 0600 files."""

    def __init__(self, path: Path) -> None:
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)

    def save(self, data: Dict[str, Any]) -> None:
        raw = json.dumps(data).encode("utf-8")
        if platform.system() == "Windows":
            protected = _dpapi_protect(raw)
            payload = {"scheme": "dpapi", "blob": base64.b64encode(protected).decode("ascii")}
            self.path.write_text(json.dumps(payload), encoding="utf-8")
        else:
            payload = {"scheme": "posix_restricted", "blob": base64.b64encode(raw).decode("ascii")}
            fd = os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            try:
                os.write(fd, json.dumps(payload).encode("utf-8"))
            finally:
                os.close(fd)
            os.chmod(self.path, 0o600)

    def load(self) -> Dict[str, Any] | None:
        if not self.path.exists():
            return None
        payload = json.loads(self.path.read_text(encoding="utf-8"))
        blob = base64.b64decode(payload["blob"])
        if payload.get("scheme") == "dpapi":
            if platform.system() != "Windows":
                raise RuntimeError("Cannot decrypt DPAPI credentials on non-Windows host")
            raw = _dpapi_unprotect(blob)
        else:
            raw = blob
        return json.loads(raw.decode("utf-8"))

    def clear(self) -> None:
        if self.path.exists():
            self.path.unlink()
