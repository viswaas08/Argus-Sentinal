#!/usr/bin/env python3
"""Validate required Firebase Vite configuration without printing secret/key values."""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path
from typing import Dict, List

REQUIRED_FIREBASE_VARS = (
    "VITE_FIREBASE_API_KEY",
    "VITE_FIREBASE_AUTH_DOMAIN",
    "VITE_FIREBASE_PROJECT_ID",
    "VITE_FIREBASE_APP_ID",
)

PLACEHOLDER_PREFIXES = ("your-", "000000", "1:000000")


def parse_env_file(path: Path) -> Dict[str, str]:
    values: Dict[str, str] = {}
    if not path.is_file():
        return values
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        values[k.strip()] = v.strip().strip('"').strip("'")
    return values


def validate_app_env(app_dir: Path, environ: Dict[str, str] | None = None) -> List[str]:
    env_map = dict(parse_env_file(app_dir / ".env"))
    source = environ if environ is not None else os.environ
    for k in REQUIRED_FIREBASE_VARS:
        if source.get(k):
            env_map[k] = source[k]
    missing: List[str] = []
    for key in REQUIRED_FIREBASE_VARS:
        val = env_map.get(key, "").strip()
        if not val or any(val.startswith(p) for p in PLACEHOLDER_PREFIXES):
            missing.append(key)
    return missing


def validate_built_dist(dist_dir: Path) -> List[str]:
    if not dist_dir.is_dir():
        return [f"Missing build output directory: {dist_dir}"]
    js_files = list((dist_dir / "assets").glob("*.js")) if (dist_dir / "assets").is_dir() else []
    if not js_files:
        return [f"No compiled JS bundles found in {dist_dir / 'assets'}"]
    combined = "\n".join(p.read_text(encoding="utf-8", errors="ignore") for p in js_files)
    errors: List[str] = []
    if 'apiKey:""' in combined or "apiKey:''" in combined:
        errors.append("Built bundle contains empty Firebase apiKey")
    if 'projectId:""' in combined or "projectId:''" in combined:
        errors.append("Built bundle contains empty Firebase projectId")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate Firebase configuration for Vite apps")
    parser.add_argument("--app-dir", required=True, help="App directory (frontend or connection-center)")
    parser.add_argument("--check-dist", action="store_true", help="Verify compiled dist bundle has non-empty config")
    args = parser.parse_args()

    app_dir = Path(args.app_dir).resolve()
    missing = validate_app_env(app_dir)
    if missing:
        print(
            f"ERROR: Missing/placeholder Firebase config in {app_dir.name}: {', '.join(missing)}",
            file=sys.stderr,
        )
        return 1
    if args.check_dist:
        dist_errs = validate_built_dist(app_dir / "dist")
        if dist_errs:
            for e in dist_errs:
                print(f"ERROR: {e}", file=sys.stderr)
            return 1
    print(f"Firebase configuration check passed for {app_dir.name}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
