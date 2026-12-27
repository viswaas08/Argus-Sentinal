#!/usr/bin/env python3
"""Synchronize and validate the authoritative release version across Argus Sentinel."""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Dict, List, Optional

REPO_ROOT = Path(__file__).resolve().parent.parent
SEMVER_RE = re.compile(r"^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$")


def read_authoritative_version(repo_root: Path = REPO_ROOT) -> str:
    version = (repo_root / "VERSION").read_text(encoding="utf-8").strip()
    if not SEMVER_RE.match(version):
        raise ValueError(f"Invalid VERSION '{version}': expected MAJOR.MINOR.PATCH")
    return version


def read_component_versions(repo_root: Path = REPO_ROOT) -> Dict[str, str]:
    tauri_conf = json.loads((repo_root / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
    cc_pkg = json.loads((repo_root / "connection-center" / "package.json").read_text(encoding="utf-8"))

    cargo_toml = (repo_root / "src-tauri" / "Cargo.toml").read_text(encoding="utf-8")
    cargo_match = re.search(r'(?m)^version\s*=\s*"([^"]+)"', cargo_toml)
    if not cargo_match:
        raise ValueError("Could not locate version in src-tauri/Cargo.toml")

    agent_cargo = (repo_root / "agent" / "Cargo.toml").read_text(encoding="utf-8")
    agent_match = re.search(r'(?m)^version\s*=\s*"([^"]+)"', agent_cargo)
    if not agent_match:
        raise ValueError("Could not locate version in agent/Cargo.toml")

    helper_cargo = (repo_root / "helper" / "Cargo.toml").read_text(encoding="utf-8")
    helper_match = re.search(r'(?m)^version\s*=\s*"([^"]+)"', helper_cargo)
    if not helper_match:
        raise ValueError("Could not locate version in helper/Cargo.toml")

    shared_cargo = (repo_root / "shared" / "Cargo.toml").read_text(encoding="utf-8")
    shared_match = re.search(r'(?m)^version\s*=\s*"([^"]+)"', shared_cargo)
    if not shared_match:
        raise ValueError("Could not locate version in shared/Cargo.toml")

    return {
        "src-tauri/tauri.conf.json": str(tauri_conf.get("version", "")),
        "src-tauri/Cargo.toml": cargo_match.group(1),
        "connection-center/package.json": str(cc_pkg.get("version", "")),
        "agent/Cargo.toml": agent_match.group(1),
        "helper/Cargo.toml": helper_match.group(1),
        "shared/Cargo.toml": shared_match.group(1),
    }


def check_versions(repo_root: Path = REPO_ROOT, tag: Optional[str] = None) -> List[str]:
    expected = read_authoritative_version(repo_root)
    errors: List[str] = []
    for rel_path, actual in read_component_versions(repo_root).items():
        if actual != expected:
            errors.append(f"{rel_path}: expected '{expected}', found '{actual}'")
    if tag is not None:
        normalized_tag = tag.strip()
        if normalized_tag.startswith("refs/tags/"):
            normalized_tag = normalized_tag[len("refs/tags/") :]
        expected_tag = f"v{expected}"
        if normalized_tag != expected_tag:
            errors.append(f"Git tag mismatch: expected '{expected_tag}', found '{normalized_tag}'")
    return errors


def write_versions(version: str, repo_root: Path = REPO_ROOT) -> None:
    if not SEMVER_RE.match(version):
        raise ValueError(f"Invalid version '{version}': expected MAJOR.MINOR.PATCH")
    (repo_root / "VERSION").write_text(f"{version}\n", encoding="utf-8")

    for rel in ("src-tauri/tauri.conf.json", "connection-center/package.json"):
        path = repo_root / rel
        data = json.loads(path.read_text(encoding="utf-8"))
        data["version"] = version
        path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")

    cargo_path = repo_root / "src-tauri" / "Cargo.toml"
    cargo_text = cargo_path.read_text(encoding="utf-8")
    cargo_path.write_text(
        re.sub(r'(?m)^version\s*=\s*"[^"]+"', f'version = "{version}"', cargo_text, count=1),
        encoding="utf-8",
    )

    init_path = repo_root / "host_agent" / "argus_agent" / "__init__.py"
    init_text = init_path.read_text(encoding="utf-8")
    init_path.write_text(
        re.sub(r'(?m)^__version__\s*=\s*"[^"]+"', f'__version__ = "{version}"', init_text, count=1),
        encoding="utf-8",
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate or sync Argus Sentinel version")
    parser.add_argument("--check", action="store_true", help="Fail if any component version differs from VERSION")
    parser.add_argument("--tag", default=None, help="Optional git tag (e.g. v1.0.3) to verify against VERSION")
    parser.add_argument("--write", default=None, help="Write a new version to VERSION and all manifests")
    args = parser.parse_args()

    if args.write:
        write_versions(args.write)
        print(f"Updated all component versions to {args.write}")
        return 0

    errors = check_versions(tag=args.tag)
    if errors:
        for err in errors:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1
    print(f"Version check passed: {read_authoritative_version()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
