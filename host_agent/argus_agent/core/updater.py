from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, Tuple


def _parse_semver(v: str) -> Tuple[int, int, int]:
    parts = [int(x) for x in v.strip().lstrip("v").split(".")[:3]]
    while len(parts) < 3:
        parts.append(0)
    return (parts[0], parts[1], parts[2])


def is_version_compatible(agent_version: str, min_compatible_version: str) -> bool:
    return _parse_semver(agent_version) >= _parse_semver(min_compatible_version)


def verify_update_checksum(artifact_path: Path, expected_sha256: str) -> bool:
    h = hashlib.sha256()
    with artifact_path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest().lower() == expected_sha256.strip().lower()


@dataclass
class UpdateCheckResult:
    allowed: bool
    reason: str


def can_apply_service_update(
    recovery_in_progress: bool,
    checksum_verified: bool,
    compatible: bool,
) -> UpdateCheckResult:
    if recovery_in_progress:
        return UpdateCheckResult(False, "Deferred: recovery command currently executing")
    if not checksum_verified:
        return UpdateCheckResult(False, "Rejected: SHA-256 checksum verification failed")
    if not compatible:
        return UpdateCheckResult(False, "Rejected: incompatible version")
    return UpdateCheckResult(True, "Ready to apply update while preserving agent identity")


def plan_uninstall(mode: Literal["desktop_only", "full_uninstall"]) -> dict:
    if mode == "desktop_only":
        return {
            "removeDesktopApp": True,
            "removeHostService": False,
            "preserveMachineIdentity": True,
            "preserveCloudRecords": True,
        }
    return {
        "removeDesktopApp": True,
        "removeHostService": True,
        "preserveMachineIdentity": False,
        "preserveCloudRecords": True,
    }
