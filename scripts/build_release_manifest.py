from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def generate_manifest(version: str, artifacts: List[Path], out_path: Path) -> Dict[str, object]:
    entries = []
    for art in artifacts:
        if art.exists() and art.is_file():
            entries.append(
                {
                    "filename": art.name,
                    "sizeBytes": art.stat().st_size,
                    "sha256": sha256_file(art),
                }
            )
    manifest = {
        "version": version,
        "minCompatibleAgentVersion": "1.0.0",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "artifacts": entries,
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest
