from pathlib import Path
from argus_agent.core.service_manager import get_service_status
from scripts.build_release_manifest import generate_manifest


def test_service_manager_reports_structured_status():
    st = get_service_status()
    assert "os" in st
    assert "installed" in st
    assert "running" in st


def test_release_manifest_computes_sha256(tmp_path: Path):
    sample = tmp_path / "Argus-Sentinel-Setup.exe"
    sample.write_bytes(b"argus-binary-payload")
    out = tmp_path / "manifest.json"
    manifest = generate_manifest("1.0.0", [sample], out)
    assert manifest["version"] == "1.0.0"
    assert len(manifest["artifacts"]) == 1
    assert len(manifest["artifacts"][0]["sha256"]) == 64
    assert out.exists()
