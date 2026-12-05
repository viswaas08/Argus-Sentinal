from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import zipfile

from argus_agent.core.logging_system import StructuredLogger, redact_secrets

ROOT = Path(__file__).resolve().parents[2]


def test_secret_redaction_strips_tokens_and_passwords():
    raw = 'Enrolling with SNT1.abcdef123456 Bearer eyJhbGciOi.payload.sig {"password": "secret", "apiKey": "AIza123"}'
    redacted = redact_secrets(raw)
    assert "abcdef123456" not in redacted
    assert "eyJhbGciOi" not in redacted
    assert '"secret"' not in redacted
    assert '"AIza123"' not in redacted
    assert "[REDACTED]" in redacted


def test_logging_disabled_and_debug_level(tmp_path: Path):
    disabled = StructuredLogger(tmp_path / "logs1", enabled=False, min_level="DEBUG")
    assert disabled.log("host-agent", "ERROR", "test", "act", "should not write") is None
    assert not (tmp_path / "logs1" / "host-agent.log").exists()

    info_only = StructuredLogger(tmp_path / "logs2", enabled=True, min_level="INFO")
    assert info_only.log("host-agent", "DEBUG", "test", "act", "skip debug") is None
    assert info_only.log("host-agent", "INFO", "test", "act", "keep info") is not None

    dbg = StructuredLogger(tmp_path / "logs3", enabled=True, min_level="DEBUG")
    entry = dbg.log("ipc", "DEBUG", "ipc-server", "get_service_status", "ok", duration_ms=12.5)
    assert entry is not None and entry["level"] == "DEBUG"
    assert (tmp_path / "logs3" / "ipc.log").exists()


def test_log_rotation_and_export_zip(tmp_path: Path):
    log_dir = tmp_path / "logs"
    logger = StructuredLogger(log_dir, enabled=True, min_level="INFO", max_bytes=120, retention_days=7)
    for i in range(5):
        logger.log("installer", "INFO", "installer", "step", f"Installing step {i} SNT1.secret{i}")
    logger.log("installer", "ERROR", "installer", "fail", "Simulated failure", error_code="5")

    rotated = list(log_dir.glob("installer.log*"))
    assert len(rotated) >= 2
    assert (log_dir / "errors.log").exists()

    # Age-based pruning
    old_file = log_dir / "installer.20200101000000.log"
    old_file.write_text("{}\n", encoding="utf-8")
    old_ts = (datetime.now(timezone.utc) - timedelta(days=30)).timestamp()
    os.utime(old_file, (old_ts, old_ts))
    assert logger.prune_old_logs() >= 1
    assert not old_file.exists()

    # Zip export with redaction
    zip_path = logger.export_zip(tmp_path / "export.zip")
    with zipfile.ZipFile(zip_path, "r") as zf:
        names = zf.namelist()
        assert "errors.log" in names
        for name in names:
            content = zf.read(name).decode("utf-8")
            assert "secret0" not in content


def test_windows_installer_and_tauri_diagnostics_cover_all_failure_stages():
    ps1 = (ROOT / "installers" / "windows" / "install-argus.ps1").read_text(encoding="utf-8")
    for required in [
        "elevation_check",
        "validate_source_binary",
        "copy_binary",
        "register_service",
        "start_service",
        "ResultJsonPath",
        "qc ArgusHostAgent",
        "NT AUTHORITY\\LocalService:(OI)(CI)F",
    ]:
        assert required in ps1

    lib_rs = (ROOT / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
    for fn_name in [
        "MISSING_INSTALLER_SCRIPT",
        "MISSING_AGENT_BINARY",
        "elevation_launch",
        "uac_elevation",
        "installer_execution",
        "result_file_invalid",
        "service_registration",
        "service_startup",
        "ipc_initialization",
        "trim_start_matches('\\u{feff}')",
        "get_log_config",
        "set_log_config",
        "read_logs",
        "export_logs",
        "clear_logs",
    ]:
        assert fn_name in lib_rs


def test_install_ps1_fixes_1639_quoting_and_utf8_bom():
    ps1 = (ROOT / "installers" / "windows" / "install-argus.ps1").read_text(encoding="utf-8")
    assert "Invoke-ScCommand" in ps1
    assert 'FileName = "sc.exe"' in ps1
    assert "System.Diagnostics.ProcessStartInfo" in ps1
    assert "--service-run" in ps1
    assert "UTF8Encoding]::new($false)" in ps1
    assert "Build-ScCreateArgumentLine" in ps1
    assert "sc.exe qc ArgusHostAgent" in ps1 or 'ArgumentLine "qc ArgusHostAgent"' in ps1


def test_resolve_log_dir_and_explicit_initialization(monkeypatch, tmp_path: Path):
    from argus_agent.core.logging_system import default_log_dir, resolve_log_dir

    custom_data = tmp_path / "custom-data"
    monkeypatch.delenv("ARGUS_LOG_DIR", raising=False)
    monkeypatch.setenv("ARGUS_DATA_DIR", str(custom_data))
    assert resolve_log_dir() == custom_data / "logs"
    assert default_log_dir() == custom_data / "logs"

    custom_logs = tmp_path / "override-logs"
    monkeypatch.setenv("ARGUS_LOG_DIR", str(custom_logs))
    assert resolve_log_dir(custom_data) == custom_logs

    logger = StructuredLogger(tmp_path / "nested" / "ArgusSentinel" / "logs")
    ok, err = logger.ensure_initialized(correlation_id="corr-init-1")
    assert ok is True
    assert err is None
    assert logger.log_dir.is_dir()


def test_logging_failure_records_last_error_and_redacts_fallback(capsys, tmp_path: Path):
    blocking_file = tmp_path / "not-a-dir"
    blocking_file.write_text("file", encoding="utf-8")

    bad_logger = StructuredLogger(blocking_file / "logs")
    ok, err = bad_logger.ensure_initialized(correlation_id="corr-bad-dir")
    assert ok is False
    assert err is not None
    assert "corr-bad-dir" in err
    assert bad_logger.last_error == err

    bad_logger.log(
        "ipc",
        "ERROR",
        "ipc-server",
        "auth_check",
        "Failed with SNT1.topsecrettoken123",
        correlation_id="corr-bad-write",
    )
    stderr_out = capsys.readouterr().err
    assert "corr-bad-write" in stderr_out
    assert "topsecrettoken123" not in stderr_out
