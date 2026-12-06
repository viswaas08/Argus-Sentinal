from __future__ import annotations

import json
import sys
from pathlib import Path


def validate_tauri_config(repo_root: Path, require_agent_binary: bool = False) -> list[str]:
    errors: list[str] = []
    tauri_dir = repo_root / "src-tauri"
    conf_path = tauri_dir / "tauri.conf.json"
    if not conf_path.is_file():
        return [f"Missing Tauri config: {conf_path}"]

    conf = json.loads(conf_path.read_text(encoding="utf-8"))
    bundle = conf.get("bundle", {})

    for icon_rel in bundle.get("icon", []):
        icon_path = (tauri_dir / icon_rel).resolve()
        if not icon_path.is_file() or icon_path.stat().st_size == 0:
            errors.append(f"Missing or empty Tauri bundle icon: {icon_rel} ({icon_path})")

    for res_rel in bundle.get("resources", []):
        if "*" in res_rel:
            parent = (tauri_dir / res_rel.split("*")[0]).resolve()
            if not parent.exists():
                errors.append(f"Missing Tauri resource directory: {res_rel} ({parent})")
        else:
            res_path = (tauri_dir / res_rel).resolve()
            if not res_path.is_file():
                errors.append(f"Missing Tauri bundle resource: {res_rel} ({res_path})")

    if require_agent_binary:
        win_bin = tauri_dir / "resources" / "argus-agent.exe"
        lin_bin = tauri_dir / "resources" / "argus-agent"
        if not win_bin.is_file() and not lin_bin.is_file():
            errors.append("No packaged argus-agent binary found in src-tauri/resources/")

    return errors


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    req_bin = "--require-binary" in sys.argv
    errs = validate_tauri_config(root, require_agent_binary=req_bin)
    if errs:
        for e in errs:
            print(f"ERROR: {e}", file=sys.stderr)
        raise SystemExit(1)
    print("Tauri icon and resource preflight passed.")
