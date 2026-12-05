from pathlib import Path
from argus_agent.cli import cli_main


ROOT = Path(__file__).resolve().parents[2]


def test_windows_powershell_installer_verifies_checksum_and_avoids_iex():
    ps1 = (ROOT / "installers" / "windows" / "install-argus.ps1").read_text(encoding="utf-8")
    assert "Get-FileHash" in ps1
    assert "SHA256" in ps1
    assert "Invoke-Expression" not in ps1
    assert "NT AUTHORITY\\LocalService" in ps1
    assert "LocalBinaryPath" in ps1


def test_linux_installer_and_systemd_hardening():
    sh = (ROOT / "installers" / "linux" / "install-argus.sh").read_text(encoding="utf-8")
    unit = (ROOT / "installers" / "linux" / "argus-agent.service").read_text(encoding="utf-8")
    assert "sha256sum" in sh
    assert "useradd --system" in sh
    assert "--local-binary" in sh
    assert "User=argus" in unit
    assert "RuntimeDirectory=argus-agent" in unit
    assert "NoNewPrivileges=true" in unit
    assert "ProtectSystem=strict" in unit


def test_platform_specific_pyinstaller_specs():
    win_spec = (ROOT / "installers" / "windows" / "argus_agent.spec").read_text(encoding="utf-8")
    linux_spec = (ROOT / "installers" / "linux" / "argus_agent_linux.spec").read_text(encoding="utf-8")
    for spec in (win_spec, linux_spec):
        assert "cli.py" in spec
        assert "collect_submodules('argus_agent')" in spec
        assert "collect_submodules('pydantic_core')" in spec
        assert "collect_dynamic_libs('pydantic_core')" in spec
        assert "collect_data_files('certifi')" in spec
        assert "upx=False" in spec
    assert "win32serviceutil" in win_spec
    assert "excludes=['win32serviceutil'" in linux_spec


def test_agent_cli_version_and_health(capsys):
    assert cli_main(["--version"]) == 0
    assert "argus-agent" in capsys.readouterr().out
    assert cli_main(["--health"]) == 0
    assert '"version"' in capsys.readouterr().out


def test_tauri_uses_real_ipc_not_echo_placeholder():
    lib_rs = (ROOT / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
    assert r"\\.\pipe\argus-sentinel-agent" in lib_rs
    assert "/run/argus-agent/argus.sock" in lib_rs
    assert "UnixStream::connect" in lib_rs
    assert "install_host_service" in lib_rs
