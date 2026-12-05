from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


def test_windows_powershell_installer_verifies_checksum_and_avoids_iex():
    ps1 = (ROOT / "installers" / "windows" / "install-argus.ps1").read_text(encoding="utf-8")
    assert "Get-FileHash" in ps1
    assert "SHA256" in ps1
    assert "Invoke-Expression" not in ps1
    assert "NT AUTHORITY\\LocalService" in ps1


def test_linux_installer_and_systemd_hardening():
    sh = (ROOT / "installers" / "linux" / "install-argus.sh").read_text(encoding="utf-8")
    unit = (ROOT / "installers" / "linux" / "argus-agent.service").read_text(encoding="utf-8")
    assert "sha256sum" in sh
    assert "useradd --system" in sh
    assert "User=argus" in unit
    assert "NoNewPrivileges=true" in unit
    assert "ProtectSystem=strict" in unit


def test_inno_setup_and_pyinstaller_present():
    iss = (ROOT / "installers" / "windows" / "ArgusAgentSetup.iss").read_text(encoding="utf-8")
    spec = (ROOT / "installers" / "windows" / "argus_agent.spec").read_text(encoding="utf-8")
    assert "ArgusAgentSetup" in iss
    assert "argus-agent" in spec
