from pathlib import Path

from argus_agent.core.updater import (
    can_apply_service_update,
    is_version_compatible,
    plan_uninstall,
    verify_update_checksum,
)


def test_version_compatibility_and_update_safety(tmp_path: Path):
    assert is_version_compatible("1.0.0", "1.0.0") is True
    assert is_version_compatible("1.2.0", "1.0.0") is True
    assert is_version_compatible("0.9.0", "1.0.0") is False

    pkg = tmp_path / "update.bin"
    pkg.write_bytes(b"valid-update")
    import hashlib

    digest = hashlib.sha256(b"valid-update").hexdigest()
    assert verify_update_checksum(pkg, digest) is True
    assert verify_update_checksum(pkg, "0" * 64) is False

    assert can_apply_service_update(True, True, True).allowed is False
    assert can_apply_service_update(False, False, True).allowed is False
    assert can_apply_service_update(False, True, True).allowed is True


def test_uninstall_modes_preserve_cloud_records():
    d_only = plan_uninstall("desktop_only")
    assert d_only["removeDesktopApp"] is True
    assert d_only["removeHostService"] is False
    assert d_only["preserveCloudRecords"] is True

    full = plan_uninstall("full_uninstall")
    assert full["removeHostService"] is True
    assert full["preserveCloudRecords"] is True
